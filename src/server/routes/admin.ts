import { Hono } from 'hono';
import { z } from 'zod';
import { catalogSchema, companySchema } from '../../shared/catalog';
import { issuesToFields, kzToday, ORDER_STATUSES } from '../../shared/order';
import type { QuoteLine } from '../../shared/pricing';
import type { AppEnv } from '../app';
import {
  createAdmin,
  endSession,
  hashPassword,
  needsRehash,
  normalizeEmail,
  requireAdmin,
  revokeOtherSessions,
  startSession,
  verifyAgainstNothing,
  verifyPassword,
} from '../auth';
import type { Sql } from '../db';
import { decodeImage, readJson } from '../http';
import { clear, clientIp, hit, type IpSource, LOGIN_WINDOW_SECONDS, type Limits, reached } from '../ratelimit';
import { getVapid, pushToAll, saveSiteUrl } from '../push';
import { getCatalog, getCompany, setKv } from '../repo';
import { demoAdminId, resetNow } from '../showroom';
import { connectBot, getTelegram, linkChats, sendToChats, TelegramError } from '../telegram';
import { base32Decode, base32Encode, otpauthUri, verifyTotp } from '../totp';

const loginSchema = z.object({ email: z.string().max(200), password: z.string().max(200), code: z.string().max(20).optional() });
/** Turning two-step sign-in on or off: the password plus a code from the authenticator app. */
const confirmSchema = z.object({ password: z.string().max(200), code: z.string().max(20) });
const unsubscribeSchema = z.object({ endpoint: z.string().max(2000) });

/**
 * What the showroom's demo cabinet may do: look after orders, prices, company details and the logo. Everything
 * else (the owner's password, 2FA, devices, push, Telegram) is refused, including endpoints added later.
 */
const DEMO_ALLOWED = new Set([
  'GET /me',
  'POST /logout',
  'GET /orders',
  'GET /orders/:id',
  'PATCH /orders/:id',
  'POST /images',
  'GET /stats',
  'GET /config',
  'PUT /catalog',
  'PUT /company',
  'POST /logo',
  'DELETE /logo',
  'POST /demo/reset',
]);
const NO_TELEGRAM = { connected: false, botUsername: null, chats: [], linkUrl: null };
const passwordSchema = z.object({ current: z.string().max(200), next: z.string().min(8).max(200) });
const patchSchema = z
  .object({ status: z.enum(ORDER_STATUSES).optional(), adminNote: z.string().max(2000).optional(), paid: z.boolean().optional() })
  .refine((v) => v.status !== undefined || v.adminNote !== undefined || v.paid !== undefined);
/** A dish photo, already resized in the browser. */
const imageSchema = z.object({ image: z.string().max(800_000) });
const MAX_DISH_PHOTO_BYTES = 450 * 1024;
const subscriptionSchema = z.object({
  endpoint: z.url({ protocol: /^https$/ }).max(2000),
  keys: z.object({ p256dh: z.string().regex(/^[A-Za-z0-9_-]{80,100}$/), auth: z.string().regex(/^[A-Za-z0-9_-]{16,32}$/) }),
});
const telegramSchema = z.object({ token: z.string().trim().min(1).max(100) });
const logoSchema = z.object({
  logo: z.string().max(450_000),
  icons: z.object({ '192': z.string().max(300_000), '512': z.string().max(300_000), '180': z.string().max(300_000) }),
});

const orderColumns = (sql: Sql) => sql`
  id, number, status, customer_name as "customerName", phone, fulfilment, zone, address, when_at as "when",
  payment, change_from as "changeFrom", paid, total, created_at as "createdAt", updated_at as "updatedAt"`;

function summarize(lines: QuoteLine[]) {
  return lines.map((l) => ({ name: l.name, variant: l.variant, addons: l.addons, qty: l.qty }));
}

/** Start of the Kazakhstan calendar day `daysBack` days ago, as an instant. */
function kzDayStart(now: Date, daysBack: number): Date {
  return new Date(`${kzToday(now, -daysBack)}T00:00:00+05:00`);
}

interface AdminDeps {
  sql: Sql;
  now: () => Date;
  fetch: typeof fetch;
  limits: Limits;
  ipSource: IpSource;
  showroom: boolean;
}

export function adminRoutes({ sql, now, fetch: fetchImpl, limits, ipSource, showroom }: AdminDeps) {
  const r = new Hono<AppEnv>();

  // Wrong passwords and codes for one account, from any address. Reaching the limit makes the account wait
  // out the window; a successful sign-in clears the count.
  const failuresKey = (email: string) => `login-fail:${email}`;
  const locked = (email: string) => reached(sql, failuresKey(email), limits.loginFailures, LOGIN_WINDOW_SECONDS);
  const failed = (email: string) => hit(sql, failuresKey(email), limits.loginFailures, LOGIN_WINDOW_SECONDS);

  /** Accepts a code once: its step must be later than the last step used. */
  async function useCode(adminId: number, secret: string, code: string): Promise<boolean> {
    const step = await verifyTotp(base32Decode(secret), code, now().getTime());
    if (step === null) return false;
    const rows = await sql`
      update app.admins set totp_last_step = ${step}
      where id = ${adminId} and (totp_last_step is null or totp_last_step < ${step})
      returning id`;
    return rows.length === 1;
  }

  r.post('/login', async (c) => {
    const parsed = loginSchema.safeParse(await readJson(c));
    if (!parsed.success) return c.json({ error: 'validation' }, 400);
    const { password, code } = parsed.data;
    const email = normalizeEmail(parsed.data.email);
    const ip = clientIp(ipSource, (n) => c.req.header(n));
    if (!(await hit(sql, `login:${ip}`, limits.loginPerIp, LOGIN_WINDOW_SECONDS))) return c.json({ error: 'rate_limited' }, 429);
    if (await locked(email)) return c.json({ error: 'rate_limited' }, 429);

    const [admin] = await sql`select id, password_hash, totp_secret, is_demo from app.admins where email = ${email}`;
    const passwordOk = admin ? await verifyPassword(password, admin.password_hash as string) : await verifyAgainstNothing(password);
    // The demo account has no password: it signs in only through the showroom's demo entrance.
    if (!admin || admin.is_demo || !passwordOk) {
      await failed(email);
      return c.json({ error: 'bad_credentials' }, 401);
    }
    if (admin.totp_secret) {
      if (!code) return c.json({ error: 'totp_required' }, 401);
      if (!(await useCode(admin.id as number, admin.totp_secret as string, code))) {
        await failed(email);
        return c.json({ error: 'bad_code' }, 401);
      }
    }
    await clear(sql, failuresKey(email));
    // Hashes from the old PBKDF2 scheme become Argon2id here, the only moment the password is known.
    if (needsRehash(admin.password_hash as string)) {
      await sql`update app.admins set password_hash = ${await hashPassword(password)} where id = ${admin.id as number}`;
    }
    await startSession(c, sql, admin.id as number);
    return c.json({ ok: true });
  });

  // Showroom: the demo cabinet opens without a password. Elsewhere these answer "no".
  r.get('/demo', (c) => c.json({ available: showroom }));

  r.post('/demo-login', async (c) => {
    if (!showroom) return c.json({ error: 'not_found' }, 404);
    const ip = clientIp(ipSource, (n) => c.req.header(n));
    const allowed = (await hit(sql, `demo-login:${ip}`, limits.demoLoginsPerIp, 3600)) && (await hit(sql, 'demo-login-all', limits.demoLoginsPerHour, 3600));
    if (!allowed) return c.json({ error: 'rate_limited' }, 429);
    await startSession(c, sql, await demoAdminId(sql), 1);
    return c.json({ ok: true });
  });

  r.use('*', requireAdmin(sql));

  r.use('*', async (c, next) => {
    if (!c.var.demo) return next();
    const method = c.req.method === 'HEAD' ? 'GET' : c.req.method;
    const route = `${method} ${c.req.path.replace(/^\/api\/admin/, '').replace(/\/\d+(?=\/|$)/g, '/:id')}`;
    return DEMO_ALLOWED.has(route) ? next() : c.json({ error: 'demo' }, 403);
  });

  r.post('/logout', async (c) => {
    await endSession(c, sql);
    return c.json({ ok: true });
  });

  r.get('/me', async (c) => {
    const [admin] = await sql`select email, totp_secret is not null as totp, is_demo as demo from app.admins where id = ${c.var.adminId}`;
    return c.json({ email: admin.email, totp: admin.totp, demo: admin.demo, showroom });
  });

  r.post('/password', async (c) => {
    const parsed = passwordSchema.safeParse(await readJson(c));
    if (!parsed.success) return c.json({ error: 'validation', fields: issuesToFields(parsed.error.issues) }, 400);
    const [admin] = await sql`select email, password_hash from app.admins where id = ${c.var.adminId}`;
    const email = admin.email as string;
    // Counted like sign-in failures, so a stolen session cannot be used to guess the password.
    if (await locked(email)) return c.json({ error: 'rate_limited' }, 429);
    if (!(await verifyPassword(parsed.data.current, admin.password_hash as string))) {
      await failed(email);
      return c.json({ error: 'bad_credentials' }, 403);
    }
    await createAdmin(sql, email, parsed.data.next);
    // A new password must lock out every device that signed in with the old one.
    const signedOut = await revokeOtherSessions(sql, c.var.adminId, c.var.sessionHash);
    return c.json({ ok: true, signedOut });
  });

  r.post('/sessions/revoke-others', async (c) => {
    return c.json({ signedOut: await revokeOtherSessions(sql, c.var.adminId, c.var.sessionHash) });
  });

  // Two-step sign-in (TOTP). Setup makes a secret that waits for its first code; enable needs the password
  // and that code; disable needs the password and a fresh code. The secret is shown only during setup.
  r.post('/2fa/setup', async (c) => {
    const [admin] = await sql`select email, totp_secret from app.admins where id = ${c.var.adminId}`;
    if (admin.totp_secret) return c.json({ error: 'already_enabled' }, 409);
    const secret = base32Encode(crypto.getRandomValues(new Uint8Array(20)));
    await sql`update app.admins set totp_pending = ${secret} where id = ${c.var.adminId}`;
    const company = await getCompany(sql);
    return c.json({ secret, uri: otpauthUri(company.name, admin.email as string, secret) });
  });

  r.post('/2fa/enable', async (c) => {
    const parsed = confirmSchema.safeParse(await readJson(c));
    if (!parsed.success) return c.json({ error: 'validation' }, 400);
    const [admin] = await sql`select email, password_hash, totp_secret, totp_pending from app.admins where id = ${c.var.adminId}`;
    const email = admin.email as string;
    if (admin.totp_secret) return c.json({ error: 'already_enabled' }, 409);
    if (!admin.totp_pending) return c.json({ error: 'no_setup' }, 400);
    if (await locked(email)) return c.json({ error: 'rate_limited' }, 429);
    if (!(await verifyPassword(parsed.data.password, admin.password_hash as string))) {
      await failed(email);
      return c.json({ error: 'bad_credentials' }, 403);
    }
    const step = await verifyTotp(base32Decode(admin.totp_pending as string), parsed.data.code, now().getTime());
    if (step === null) {
      await failed(email);
      return c.json({ error: 'bad_code' }, 400);
    }
    await sql`
      update app.admins set totp_secret = totp_pending, totp_pending = null, totp_last_step = ${step}
      where id = ${c.var.adminId}`;
    // Devices that signed in with the password alone sign in again, now with a code.
    const signedOut = await revokeOtherSessions(sql, c.var.adminId, c.var.sessionHash);
    return c.json({ ok: true, signedOut });
  });

  r.post('/2fa/disable', async (c) => {
    const parsed = confirmSchema.safeParse(await readJson(c));
    if (!parsed.success) return c.json({ error: 'validation' }, 400);
    const [admin] = await sql`select email, password_hash, totp_secret from app.admins where id = ${c.var.adminId}`;
    const email = admin.email as string;
    if (!admin.totp_secret) return c.json({ ok: true });
    if (await locked(email)) return c.json({ error: 'rate_limited' }, 429);
    if (!(await verifyPassword(parsed.data.password, admin.password_hash as string))) {
      await failed(email);
      return c.json({ error: 'bad_credentials' }, 403);
    }
    if (!(await useCode(c.var.adminId, admin.totp_secret as string, parsed.data.code))) {
      await failed(email);
      return c.json({ error: 'bad_code' }, 400);
    }
    await sql`update app.admins set totp_secret = null, totp_pending = null, totp_last_step = null where id = ${c.var.adminId}`;
    return c.json({ ok: true });
  });

  r.get('/orders', async (c) => {
    const status = c.req.query('status');
    const statusFilter: string | null = status && (ORDER_STATUSES as readonly string[]).includes(status) ? status : null;
    const limit = Math.min(Math.max(Number(c.req.query('limit')) || 100, 1), 200);
    const before = Number(c.req.query('before')) || null;
    const rows = await sql`
      select ${orderColumns(sql)}, quote->'lines' as lines
      from app.orders
      where (${statusFilter}::text is null or status = ${statusFilter})
        and (${before}::int is null or number < ${before})
      order by created_at desc, id desc
      limit ${limit}`;
    const counts = Object.fromEntries(ORDER_STATUSES.map((st) => [st, 0])) as Record<string, number>;
    for (const row of await sql`select status, count(*)::int as n from app.orders group by status`) counts[row.status as string] = row.n as number;
    return c.json({ orders: rows.map((o) => ({ ...o, lines: summarize((o.lines as QuoteLine[]) ?? []) })), counts });
  });

  r.get('/orders/:id{[0-9]+}', async (c) => {
    const id = Number(c.req.param('id'));
    const [order] = await sql`
      select ${orderColumns(sql)}, comment, admin_note as "adminNote", lang, quote
      from app.orders where id = ${id}`;
    if (!order) return c.json({ error: 'not_found' }, 404);
    return c.json(order);
  });

  r.patch('/orders/:id{[0-9]+}', async (c) => {
    const parsed = patchSchema.safeParse(await readJson(c));
    if (!parsed.success) return c.json({ error: 'validation' }, 400);
    const { status, adminNote, paid } = parsed.data;
    const rows = await sql`
      update app.orders set
        status = coalesce(${status ?? null}, status),
        admin_note = coalesce(${adminNote ?? null}, admin_note),
        paid = coalesce(${paid ?? null}::boolean, paid),
        updated_at = now()
      where id = ${Number(c.req.param('id'))}
      returning id, status, paid, admin_note as "adminNote"`;
    if (rows.length === 0) return c.json({ error: 'not_found' }, 404);
    return c.json(rows[0]);
  });

  // A dish photo: checked by its bytes (JPEG, PNG or WebP only), stored once, served as /api/img/<id>.
  r.post('/images', async (c) => {
    const parsed = imageSchema.safeParse(await readJson(c));
    if (!parsed.success) return c.json({ error: 'validation' }, 400);
    if (!(await hit(sql, `images:${c.var.adminId}`, 200, 3600))) return c.json({ error: 'rate_limited' }, 429);
    const image = decodeImage(parsed.data.image, MAX_DISH_PHOTO_BYTES);
    if (image === 'too_large') return c.json({ error: 'too_large' }, 400);
    if (image === null) return c.json({ error: 'not_an_image' }, 400);
    const [row] = await sql`insert into app.images (mime, data) values (${image.mime}, ${image.data}) returning id`;
    return c.json({ id: row.id, url: `/api/img/${row.id}` });
  });

  r.get('/stats', async (c) => {
    const t = now();
    const [s] = await sql`
      select
        count(*) filter (where created_at >= ${kzDayStart(t, 0)})::int as today_count,
        coalesce(sum(total) filter (where created_at >= ${kzDayStart(t, 0)}), 0)::int as today_sum,
        count(*) filter (where created_at >= ${kzDayStart(t, 6)})::int as week_count,
        coalesce(sum(total) filter (where created_at >= ${kzDayStart(t, 6)}), 0)::int as week_sum,
        count(*) filter (where created_at >= ${kzDayStart(t, 29)})::int as month_count,
        coalesce(sum(total) filter (where created_at >= ${kzDayStart(t, 29)}), 0)::int as month_sum
      from app.orders where status <> 'cancelled'`;
    return c.json({
      today: { count: s.today_count, sum: s.today_sum },
      week: { count: s.week_count, sum: s.week_sum },
      month: { count: s.month_count, sum: s.month_sum },
    });
  });

  r.get('/config', async (c) => {
    const [catalog, company, tgState] = await Promise.all([getCatalog(sql), getCompany(sql), getTelegram(sql)]);
    // The demo cabinet never sees the owner's bot, chats or link code (the code would let anyone add a chat).
    const telegram =
      tgState && !c.var.demo
        ? { connected: tgState.chats.length > 0, botUsername: tgState.botUsername, chats: tgState.chats, linkUrl: `https://t.me/${tgState.botUsername}?start=${tgState.linkCode}` }
        : NO_TELEGRAM;
    return c.json({ catalog, company, telegram });
  });

  r.post('/demo/reset', async (c) => {
    if (!showroom) return c.json({ error: 'not_found' }, 404);
    await resetNow(sql, now());
    return c.json({ ok: true });
  });

  r.get('/push/key', async (c) => c.json({ publicKey: (await getVapid(sql)).publicKey }));

  r.post('/push/subscribe', async (c) => {
    const parsed = subscriptionSchema.safeParse(await readJson(c));
    if (!parsed.success) return c.json({ error: 'validation', fields: issuesToFields(parsed.error.issues) }, 400);
    const { endpoint, keys } = parsed.data;
    await sql`
      insert into app.push_subscriptions (endpoint, p256dh, auth, admin_id) values (${endpoint}, ${keys.p256dh}, ${keys.auth}, ${c.var.adminId})
      on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, admin_id = excluded.admin_id`;
    await saveSiteUrl(sql, c.req.header('origin'));
    return c.json({ ok: true });
  });

  r.post('/push/unsubscribe', async (c) => {
    const parsed = unsubscribeSchema.safeParse(await readJson(c));
    if (!parsed.success) return c.json({ error: 'validation' }, 400);
    // Only this owner's own subscription.
    await sql`delete from app.push_subscriptions where endpoint = ${parsed.data.endpoint} and admin_id = ${c.var.adminId}`;
    return c.json({ ok: true });
  });

  r.post('/push/test', async (c) => {
    const result = await pushToAll(sql, fetchImpl, { title: 'Проверка уведомлений', body: 'Так будут приходить новые заказы.', url: '/admin/', tag: 'test' });
    return c.json(result);
  });

  r.post('/telegram', async (c) => {
    const parsed = telegramSchema.safeParse(await readJson(c));
    if (!parsed.success) return c.json({ error: 'validation' }, 400);
    try {
      const state = await connectBot(sql, fetchImpl, parsed.data.token);
      await saveSiteUrl(sql, c.req.header('origin'));
      return c.json({ botUsername: state.botUsername, linkUrl: `https://t.me/${state.botUsername}?start=${state.linkCode}`, chats: state.chats });
    } catch (e) {
      if (e instanceof TelegramError) return c.json({ error: 'telegram', message: e.message }, 400);
      throw e;
    }
  });

  r.post('/telegram/link', async (c) => {
    try {
      const found = await linkChats(sql, fetchImpl);
      if (found.length === 0) return c.json({ error: 'no_start' }, 404);
      const state = await getTelegram(sql);
      if (state) await sendToChats(fetchImpl, { ...state, chats: found }, 'Готово. Сюда будут приходить новые заказы.');
      return c.json({ chats: state?.chats ?? found });
    } catch (e) {
      if (e instanceof TelegramError) return c.json({ error: 'telegram', message: e.message }, 400);
      throw e;
    }
  });

  r.post('/telegram/test', async (c) => {
    const state = await getTelegram(sql);
    if (!state || state.chats.length === 0) return c.json({ error: 'not_connected' }, 400);
    const results = await sendToChats(fetchImpl, state, 'Проверка: так будут приходить новые заказы.');
    return c.json({ sent: results.filter((r) => r.status === 'fulfilled').length });
  });

  r.delete('/telegram', async (c) => {
    await sql`delete from app.kv where key = 'telegram'`;
    return c.json({ ok: true });
  });

  // Body size limits for the next three routes are set in app.ts.
  r.put('/catalog', async (c) => {
    const parsed = catalogSchema.safeParse(await readJson(c));
    if (!parsed.success) {
      return c.json({ error: 'validation', fields: issuesToFields(parsed.error.issues), issues: parsed.error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message })) }, 400);
    }
    await setKv(sql, 'catalog', parsed.data);
    // Photos no dish uses any more go after a day (a fresh upload may be about to be saved into a dish).
    const used = parsed.data.dishes.map((d) => /^\/api\/img\/(\d+)$/.exec(d.photo ?? '')?.[1]).filter(Boolean).map(Number);
    await sql`delete from app.images where created_at < now() - interval '1 day' and not (id = any(${used}::int[]))`;
    return c.json({ catalog: parsed.data });
  });

  r.put('/company', async (c) => {
    const parsed = companySchema.safeParse(await readJson(c));
    if (!parsed.success) return c.json({ error: 'validation', fields: issuesToFields(parsed.error.issues) }, 400);
    const current = await getCompany(sql);
    const company = { ...parsed.data, logoVersion: current.logoVersion };
    await setKv(sql, 'company', company);
    return c.json({ company });
  });

  r.post('/logo', async (c) => {
    const parsed = logoSchema.safeParse(await readJson(c));
    if (!parsed.success) return c.json({ error: 'validation', fields: issuesToFields(parsed.error.issues) }, 400);
    const files = [
      ['logo', parsed.data.logo, 320 * 1024],
      ['icon-192', parsed.data.icons['192'], 200 * 1024],
      ['icon-512', parsed.data.icons['512'], 200 * 1024],
      ['icon-180', parsed.data.icons['180'], 200 * 1024],
    ] as const;
    const decoded = files.map(([name, data, max]) => ({ name, image: decodeImage(data, max) }));
    const bad = decoded.filter((d) => d.image === null || d.image === 'too_large').map((d) => d.name);
    if (bad.length > 0) return c.json({ error: 'validation', fields: bad }, 400);
    const company = await getCompany(sql);
    const logoVersion = (company.logoVersion ?? 0) + 1;
    await sql.begin(async (tx) => {
      for (const { name, image } of decoded) {
        const { mime, data } = image as { mime: string; data: Uint8Array };
        await tx`
          insert into app.assets (name, mime, data, updated_at) values (${name}, ${mime}, ${data}, now())
          on conflict (name) do update set mime = excluded.mime, data = excluded.data, updated_at = now()`;
      }
    });
    await setKv(sql, 'company', { ...company, logoVersion });
    return c.json({ logoVersion });
  });

  r.delete('/logo', async (c) => {
    await sql`delete from app.assets where name in ('logo', 'icon-192', 'icon-512', 'icon-180')`;
    const company = await getCompany(sql);
    await setKv(sql, 'company', { ...company, logoVersion: null });
    return c.json({ logoVersion: null });
  });

  return r;
}

