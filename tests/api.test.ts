import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app';
import { migrate, type Sql } from '../src/server/db';
import { setKv } from '../src/server/repo';
import { demoCatalog } from '../src/shared/demo';
import { freshDb, json, orderWithPhone, resetData, validOrder } from './helpers';

let db: Awaited<ReturnType<typeof freshDb>>;
let sql: Sql;
let app: ReturnType<typeof createApp>;
/** Wednesday 2 December 2026, 12:00 in Kazakhstan. */
let clock = Date.parse('2026-12-02T12:00:00+05:00');

beforeAll(async () => {
  db = await freshDb();
  sql = db.sql;
  await migrate(sql);
  app = createApp({ sql, onOrderCreated: () => {}, now: () => new Date(clock) });
});
afterAll(async () => db.drop());
beforeEach(async () => {
  await resetData(sql);
  clock = Date.parse('2026-12-02T12:00:00+05:00');
});

let ipSeq = 0;
const postOrder = (body: unknown, ip = `10.0.${(++ipSeq >> 8) & 255}.${ipSeq & 255}`) => app.request('/api/orders', json(body, { 'x-forwarded-for': ip }));
const withHours = (open: string, close: string) => setKv(sql, 'catalog', { ...demoCatalog, hours: { ...demoCatalog.hours, open, close } });

describe('GET /api/catalog', () => {
  it('seeds the demo menu and company on a fresh install and tells the server time', async () => {
    await sql`delete from app.kv`;
    const res = await app.request('/api/catalog');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-cache');
    const body = await res.json();
    expect(body.catalog.dishes).toHaveLength(demoCatalog.dishes.length);
    expect(body.company.name).toBe('Дастархан');
    expect(body.now).toBe('2026-12-02T07:00:00.000Z');
  });

  it('hides dishes taken off the menu', async () => {
    await setKv(sql, 'catalog', { ...demoCatalog, dishes: demoCatalog.dishes.map((d) => (d.id === 'plov' ? { ...d, hidden: true } : d)) });
    const body = await (await app.request('/api/catalog')).json();
    expect(body.catalog.dishes.map((d: { id: string }) => d.id)).not.toContain('plov');
  });
});

describe('POST /api/orders', () => {
  it('creates an order priced by the server and gives the customer a private status link', async () => {
    const res = await postOrder(validOrder());
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toMatchObject({ number: 1001, total: 8900 });
    expect(body.track).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const [row] = await sql`select status, phone, fulfilment, zone, address, when_at, payment, change_from, paid, total, quote, track_hash from app.orders`;
    expect(row).toMatchObject({ status: 'new', phone: '77011234567', fulfilment: 'delivery', zone: 'Центр', when_at: null, payment: 'cash', change_from: 10000, paid: false, total: 8900 });
    expect(row.quote.lines.map((l: { dishId: string }) => l.dishId)).toEqual(['beshbarmak', 'margarita']);
    expect(row.track_hash).not.toContain(body.track);
  });

  it('ignores prices sent by the browser', async () => {
    const order = validOrder({ total: 1, items: [{ dishId: 'beshbarmak', qty: 1, price: 1 }] });
    expect((await (await postOrder(order)).json()).total).toBe(3900 + 600);
  });

  it('numbers orders one after another', async () => {
    const a = await (await postOrder(orderWithPhone('8 701 000 00 01'))).json();
    const b = await (await postOrder(orderWithPhone('8 701 000 00 02'))).json();
    expect([a.number, b.number]).toEqual([1001, 1002]);
  });

  it('returns the same order and the same status link for a repeated clientKey', async () => {
    const order = validOrder();
    const first = await (await postOrder(order)).json();
    const again = await postOrder({ ...order, customer: { ...order.customer, name: 'Другое имя' } });
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(first);
    const [{ n, name }] = await sql`select count(*)::int as n, max(customer_name) as name from app.orders`;
    expect([n, name]).toEqual([1, 'Айгуль']);
  });

  it('takes pickup without an address and without a minimum', async () => {
    const order = validOrder({ fulfilment: 'pickup', zoneId: null, items: [{ dishId: 'tea', variantId: 'plain', qty: 1 }], customer: { name: 'Ерлан', phone: '87012223344' } });
    const res = await postOrder(order);
    expect(res.status).toBe(201);
    expect((await res.json()).total).toBe(900);
  });

  it('refuses a delivery below the zone minimum and says how much', async () => {
    const res = await postOrder(validOrder({ items: [{ dishId: 'cola', qty: 1 }] }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'below_min', minOrder: 3000 });
  });

  it('refuses a dish that ran out, with its index, and dishes or zones the menu no longer has', async () => {
    const out = await postOrder(validOrder({ items: [{ dishId: 'beshbarmak', qty: 1 }, { dishId: 'chicken-burger', qty: 1 }] }));
    expect(out.status).toBe(409);
    expect(await out.json()).toEqual({ error: 'unavailable', index: 1 });
    const gone = await postOrder(validOrder({ items: [{ dishId: 'sushi', qty: 1 }] }));
    expect(gone.status).toBe(409);
    expect(await gone.json()).toMatchObject({ error: 'catalog_changed', code: 'unknown_dish', index: 0 });
    const zone = await postOrder(validOrder({ zoneId: 'moon' }));
    expect(await zone.json()).toMatchObject({ error: 'catalog_changed', code: 'unknown_zone' });
  });

  it('needs a size for a dish with sizes and a sane quantity', async () => {
    const res = await postOrder(validOrder({ items: [{ dishId: 'margarita', qty: 1 }] }));
    expect(await res.json()).toEqual({ error: 'validation', fields: ['items.0'] });
    const qty = await postOrder(validOrder({ items: [{ dishId: 'beshbarmak', qty: 500 }] }));
    expect(await qty.json()).toEqual({ error: 'validation', fields: ['items.0'] });
  });

  it('accepts only the payment methods the owner turned on', async () => {
    await setKv(sql, 'catalog', { ...demoCatalog, hours: { ...demoCatalog.hours, open: '00:00', close: '00:00' }, payments: { ...demoCatalog.payments, card: false } });
    const res = await postOrder(validOrder({ payment: 'card' }));
    expect(await res.json()).toEqual({ error: 'validation', fields: ['payment'] });
    expect((await postOrder(orderWithPhone('8 701 000 00 09', { payment: 'kaspi' }))).status).toBe(201);
  });

  it('takes "as soon as possible" only while open, and a later time only from the offered ones', async () => {
    await withHours('10:00', '23:00');
    clock = Date.parse('2026-12-02T23:30:00+05:00');
    const closed = await postOrder(validOrder());
    expect(closed.status).toBe(400);
    expect(await closed.json()).toEqual({ error: 'closed', opensAt: '2026-12-03T10:00' });
    expect((await postOrder(orderWithPhone('8 701 000 00 03', { when: { at: '2026-12-03T11:00' } }))).status).toBe(201);
    for (const at of ['2026-12-03T10:15', '2026-12-03T09:00', '2026-12-02T23:45', '2026-12-09T12:00']) {
      const res = await postOrder(orderWithPhone('8 701 000 00 04', { when: { at } }));
      expect(await res.json(), at).toEqual({ error: 'validation', fields: ['when'] });
    }
    const [row] = await sql`select when_at from app.orders`;
    expect(row.when_at).toBe('2026-12-03T11:00');
  });

  it('rejects a bad phone, a missing address, no consent and a filled honeypot', async () => {
    const bad = validOrder();
    expect(await (await postOrder({ ...bad, customer: { ...bad.customer, phone: '12345' } })).json()).toMatchObject({ fields: ['customer.phone'] });
    expect(await (await postOrder({ ...bad, customer: { ...bad.customer, address: '' } })).json()).toMatchObject({ fields: ['customer.address'] });
    expect((await postOrder(validOrder({ consent: false }))).status).toBe(400);
    expect((await postOrder(validOrder({ website: 'http://spam.example' }))).status).toBe(400);
  });

  it('limits one address to 10 new orders in 10 minutes', async () => {
    for (let i = 0; i < 10; i++) expect((await postOrder(orderWithPhone(`8 701 100 00 ${String(i).padStart(2, '0')}`), '10.9.9.9')).status).toBe(201);
    expect((await postOrder(orderWithPhone('8 701 100 00 10'), '10.9.9.9')).status).toBe(429);
    expect((await postOrder(orderWithPhone('8 701 100 00 11'), '10.9.9.10')).status).toBe(201);
  });

  it('takes only JSON', async () => {
    const res = await app.request('/api/orders', { method: 'POST', headers: { 'content-type': 'text/plain', 'sec-fetch-site': 'same-origin' }, body: 'hello' });
    expect(res.status).toBe(415);
    const broken = await app.request('/api/orders', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"clientKey":' });
    expect(broken.status).toBe(400);
  });
});

describe('the customer status page', () => {
  it('shows the customer their own order and its status, never anyone else\'s', async () => {
    const mine = await (await postOrder(validOrder())).json();
    const theirs = await (await postOrder(orderWithPhone('8 702 000 00 00', { customer: { name: 'Чужой', phone: '87020000000', address: 'ул. Сатпаева 1' } }))).json();
    const res = await app.request(`/api/orders/track/${mine.track}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.json();
    expect(body).toMatchObject({ number: mine.number, status: 'new', fulfilment: 'delivery', total: 8900, payment: 'cash', when: null });
    expect(body.lines).toHaveLength(2);
    expect(JSON.stringify(body)).not.toContain('Чужой');
    // No phone or address on this page: the link may be forwarded.
    expect(JSON.stringify(body)).not.toContain('77011234567');
    expect(JSON.stringify(body)).not.toContain('Абая');

    await sql`update app.orders set status = 'delivering' where number = ${mine.number}`;
    expect((await (await app.request(`/api/orders/track/${mine.track}`)).json()).status).toBe('delivering');
    expect((await (await app.request(`/api/orders/track/${theirs.track}`)).json()).number).toBe(theirs.number);
  });

  it('answers 404 for a wrong or malformed link', async () => {
    await postOrder(validOrder());
    for (const t of ['A'.repeat(43), 'x', `${'A'.repeat(42)}%`, '../../admin/orders']) {
      expect((await app.request(`/api/orders/track/${encodeURIComponent(t)}`)).status, t).toBe(404);
    }
  });
});
