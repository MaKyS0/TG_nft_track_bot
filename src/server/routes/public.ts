import { Hono } from 'hono';
import { isOpen, nextOpening, slotsFor } from '../../shared/hours';
import { issuesToFields, orderInputSchema } from '../../shared/order';
import { type Quote, QuoteError, quote } from '../../shared/pricing';
import type { AppEnv, Deps } from '../app';
import { sha256Hex } from '../b64';
import { readJson } from '../http';
import { clientIp, hit, type IpSource, type Limits } from '../ratelimit';
import { findOrderByClientKey, getCatalog, getCompany, insertOrder, trackToken } from '../repo';

/** Menu changes while a customer was ordering: their basket mentions something that is gone. */
const CHANGED = new Set(['unknown_dish', 'unknown_variant', 'unknown_addon', 'unknown_zone', 'unknown_service', 'delivery_off', 'pickup_off']);
/** A time chosen a few minutes ago is still fine. */
const GRACE_MS = 10 * 60_000;
const TRACK_RE = /^[A-Za-z0-9_-]{43}$/;

export function publicRoutes(deps: Required<Pick<Deps, 'sql' | 'now' | 'onOrderCreated'>> & { limits: Limits; ipSource: IpSource }) {
  const { sql, now, limits, ipSource } = deps;
  const r = new Hono<AppEnv>();

  r.get('/health', (c) => c.json({ ok: true }));

  // The menu for customers (without dishes taken off it) and the server time: the app works out
  // "open now" and the times it offers from the menu's hours and this clock, not the phone's.
  r.get('/catalog', async (c) => {
    const [catalog, company] = await Promise.all([getCatalog(sql), getCompany(sql)]);
    c.header('Cache-Control', 'no-cache');
    return c.json({ catalog: { ...catalog, dishes: catalog.dishes.filter((d) => !d.hidden) }, company, now: now().toISOString() });
  });

  // The body size limit is set in app.ts.
  r.post('/orders', async (c) => {
    const body = await readJson(c);
    if (body === undefined) return c.json({ error: 'bad_json' }, 400);
    const parsed = orderInputSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: 'validation', fields: issuesToFields(parsed.error.issues) }, 400);
    const input = parsed.data;

    // A retry of an order that already went through (double tap, flaky network).
    const existing = await findOrderByClientKey(sql, input.clientKey);
    if (existing) return c.json({ number: existing.number, total: existing.total, track: await trackToken(sql, input.clientKey) }, 200);

    const catalog = await getCatalog(sql);
    let priced: Quote;
    try {
      priced = quote(catalog, { items: input.items, fulfilment: input.fulfilment, zoneId: input.zoneId ?? null, services: input.services });
    } catch (e) {
      if (!(e instanceof QuoteError)) throw e;
      if (e.code === 'unavailable') return c.json({ error: 'unavailable', index: e.index }, 409);
      if (CHANGED.has(e.code)) return c.json({ error: 'catalog_changed', code: e.code, index: e.index ?? null }, 409);
      return c.json({ error: 'validation', fields: [e.index === undefined ? (e.code === 'zone_required' ? 'zoneId' : 'items') : `items.${e.index}`] }, 400);
    }
    if (priced.belowMin) return c.json({ error: 'below_min', minOrder: priced.minOrder }, 400);
    if (!catalog.payments[input.payment]) return c.json({ error: 'validation', fields: ['payment'] }, 400);

    const t = now();
    let whenAt: string | null = null;
    if (input.when === 'asap') {
      if (!isOpen(catalog.hours, t)) return c.json({ error: 'closed', opensAt: nextOpening(catalog.hours, t) }, 400);
    } else {
      const lead = input.fulfilment === 'delivery' ? catalog.delivery.deliveryMinutes : catalog.delivery.pickupMinutes;
      const offered = new Set([...slotsFor(catalog.hours, t, lead), ...slotsFor(catalog.hours, new Date(t.getTime() - GRACE_MS), lead)]);
      if (!offered.has(input.when.at)) return c.json({ error: 'validation', fields: ['when'] }, 400);
      whenAt = input.when.at;
    }

    // Only orders that would be created count: retries and rejected forms do not use the limits up.
    // Per address, per phone number and for everyone together, each checked only if the previous passed.
    const ip = clientIp(ipSource, (n) => c.req.header(n));
    const allowed =
      (await hit(sql, `order:${ip}`, limits.ordersPerIp, 600)) &&
      (await hit(sql, `order-phone:${input.customer.phone}`, limits.ordersPerPhone, 86_400)) &&
      (await hit(sql, 'order-all', limits.ordersPerHour, 3600));
    if (!allowed) return c.json({ error: 'rate_limited' }, 429);

    const track = await trackToken(sql, input.clientKey);
    const order = await insertOrder(sql, {
      clientKey: input.clientKey,
      trackHash: await sha256Hex(track),
      customerName: input.customer.name,
      phone: input.customer.phone,
      fulfilment: input.fulfilment,
      zone: priced.delivery?.name.ru ?? null,
      address: input.fulfilment === 'delivery' ? input.customer.address : '',
      whenAt,
      payment: input.payment,
      changeFrom: input.payment === 'cash' ? (input.changeFrom ?? null) : null,
      comment: input.customer.comment,
      lang: input.lang,
      quote: priced,
    });
    if (order.created) deps.onOrderCreated(order.id);
    return c.json({ number: order.number, total: order.total, track }, order.created ? 201 : 200);
  });

  // The customer's own order, by the private link they got after ordering. No phone or address here:
  // the link may get forwarded.
  r.get('/orders/track/:token', async (c) => {
    const token = c.req.param('token');
    if (!TRACK_RE.test(token)) return c.json({ error: 'not_found' }, 404);
    const [o] = await sql`
      select number, status, fulfilment, when_at, payment, paid, total, quote, created_at, updated_at
      from app.orders where track_hash = ${await sha256Hex(token)}`;
    if (!o) return c.json({ error: 'not_found' }, 404);
    const q = o.quote as Quote;
    c.header('Cache-Control', 'no-store');
    return c.json({
      number: o.number,
      status: o.status,
      fulfilment: o.fulfilment,
      when: o.when_at,
      payment: o.payment,
      paid: o.paid,
      total: o.total,
      lines: q.lines.map((l) => ({ name: l.name, variant: l.variant, addons: l.addons, qty: l.qty, total: l.total, photo: l.photo })),
      services: q.services,
      delivery: q.delivery ? { price: q.delivery.price, free: q.delivery.free } : null,
      createdAt: o.created_at,
      updatedAt: o.updated_at,
    });
  });

  return r;
}
