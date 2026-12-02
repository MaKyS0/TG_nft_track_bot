import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app';
import { createAdmin } from '../src/server/auth';
import { migrate, type Sql } from '../src/server/db';
import { demoCatalog, demoCompany } from '../src/shared/demo';
import { freshDb, json, resetData, TINY_PNG, validOrder } from './helpers';

let db: Awaited<ReturnType<typeof freshDb>>;
let sql: Sql;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  db = await freshDb();
  sql = db.sql;
  await migrate(sql);
  app = createApp({ sql, onOrderCreated: () => {} });
});
afterAll(async () => db.drop());
beforeEach(async () => {
  await resetData(sql);
  await createAdmin(sql, 'owner@example.kz', 'correct horse 1');
});

const login = (email = 'owner@example.kz', password = 'correct horse 1', ip = '10.1.1.1') =>
  app.request('/api/admin/login', json({ email, password }, { 'x-forwarded-for': ip }));

async function session(): Promise<string> {
  const res = await login();
  const cookie = res.headers.get('set-cookie') ?? '';
  return cookie.split(';')[0];
}

const as = (cookie: string, init: RequestInit = {}) => ({ ...init, headers: { ...(init.headers as Record<string, string>), cookie } });
const send = (method: string, body: unknown, cookie: string) => as(cookie, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

async function placeOrder(overrides: Record<string, unknown> = {}) {
  const res = await app.request('/api/orders', json(validOrder(overrides), { 'x-forwarded-for': `10.2.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` }));
  return (await res.json()) as { number: number; total: number };
}

describe('login', () => {
  it('rejects a wrong password', async () => {
    const res = await login('owner@example.kz', 'nope');
    expect(res.status).toBe(401);
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('sets an httpOnly session cookie for the right password, any email case', async () => {
    const res = await login('  Owner@Example.KZ ');
    expect(res.status).toBe(200);
    const cookie = res.headers.get('set-cookie') ?? '';
    expect(cookie).toMatch(/^sid=[A-Za-z0-9_-]{43};/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Path=\/api(;|$)/);
    const [row] = await sql`select count(*)::int as n from app.sessions`;
    expect(row.n).toBe(1);
  });

  it('marks the cookie Secure behind https', async () => {
    const res = await app.request('/api/admin/login', json({ email: 'owner@example.kz', password: 'correct horse 1' }, { 'x-forwarded-proto': 'https' }));
    expect(res.headers.get('set-cookie')).toMatch(/Secure/);
  });

  it('blocks an address after 10 attempts in 15 minutes', async () => {
    for (let i = 0; i < 10; i++) expect((await login('owner@example.kz', 'wrong', '10.7.7.7')).status).toBe(401);
    expect((await login('owner@example.kz', 'correct horse 1', '10.7.7.7')).status).toBe(429);
  });
});

describe('session', () => {
  it('lets the owner in with the cookie and keeps others out', async () => {
    expect((await app.request('/api/admin/me')).status).toBe(401);
    expect((await app.request('/api/admin/me', as('sid=forged'))).status).toBe(401);
    const cookie = await session();
    const me = await app.request('/api/admin/me', as(cookie));
    expect(await me.json()).toEqual({ email: 'owner@example.kz', totp: false, demo: false, showroom: false });
  });

  it('expires sessions after their time', async () => {
    const cookie = await session();
    await sql`update app.sessions set expires_at = now() - interval '1 minute'`;
    expect((await app.request('/api/admin/me', as(cookie))).status).toBe(401);
  });

  it('logs out by deleting the session', async () => {
    const cookie = await session();
    const res = await app.request('/api/admin/logout', send('POST', {}, cookie));
    expect(res.status).toBe(200);
    expect((await app.request('/api/admin/me', as(cookie))).status).toBe(401);
  });

  it('changes the password only with the current one', async () => {
    const cookie = await session();
    expect((await app.request('/api/admin/password', send('POST', { current: 'bad', next: 'new password 2' }, cookie))).status).toBe(403);
    expect((await app.request('/api/admin/password', send('POST', { current: 'correct horse 1', next: 'short' }, cookie))).status).toBe(400);
    expect((await app.request('/api/admin/password', send('POST', { current: 'correct horse 1', next: 'new password 2' }, cookie))).status).toBe(200);
    expect((await login('owner@example.kz', 'correct horse 1', '10.3.3.3')).status).toBe(401);
    expect((await login('owner@example.kz', 'new password 2', '10.3.3.3')).status).toBe(200);
  });

  it('signs out every other device when the password changes, but keeps this one', async () => {
    const here = await session();
    const phone = await session();
    const res = await app.request('/api/admin/password', send('POST', { current: 'correct horse 1', next: 'new password 2' }, here));
    expect(await res.json()).toEqual({ ok: true, signedOut: 1 });
    expect((await app.request('/api/admin/me', as(here))).status).toBe(200);
    expect((await app.request('/api/admin/me', as(phone))).status).toBe(401);
  });

  it('signs out other devices on request and leaves other owners alone', async () => {
    await createAdmin(sql, 'manager@example.kz', 'manager pass 1');
    const here = await session();
    const tablet = await session();
    const managerRes = await login('manager@example.kz', 'manager pass 1', '10.4.4.4');
    const manager = (managerRes.headers.get('set-cookie') ?? '').split(';')[0];

    const res = await app.request('/api/admin/sessions/revoke-others', send('POST', {}, here));
    expect(await res.json()).toEqual({ signedOut: 1 });
    expect((await app.request('/api/admin/me', as(here))).status).toBe(200);
    expect((await app.request('/api/admin/me', as(tablet))).status).toBe(401);
    expect((await app.request('/api/admin/me', as(manager))).status).toBe(200);
  });

  it('requires a session to sign out other devices', async () => {
    expect((await app.request('/api/admin/sessions/revoke-others', json({}))).status).toBe(401);
  });
});

describe('orders in the cabinet', () => {
  it('lists orders newest first with counts per status', async () => {
    const a = await placeOrder();
    const b = await placeOrder();
    const cookie = await session();
    const body = await (await app.request('/api/admin/orders', as(cookie))).json();
    expect(body.orders.map((o: { number: number }) => o.number)).toEqual([b.number, a.number]);
    expect(body.counts).toEqual({ new: 2, confirmed: 0, done: 0, cancelled: 0 });
    expect(body.orders[0]).toMatchObject({ status: 'new', customerName: 'Айгуль', phone: '77011234567', city: 'Алматы', total: 16800 });
    expect(body.orders[0].lines).toHaveLength(2);
  });

  it('filters by status', async () => {
    await placeOrder();
    const cookie = await session();
    const body = await (await app.request('/api/admin/orders?status=done', as(cookie))).json();
    expect(body.orders).toEqual([]);
  });

  it('shows the full order with its photos and updates status and note', async () => {
    await placeOrder({ photos: [TINY_PNG] });
    const cookie = await session();
    const [{ id }] = await sql`select id from app.orders`;
    const detail = await (await app.request(`/api/admin/orders/${id}`, as(cookie))).json();
    expect(detail).toMatchObject({ number: 1001, comment: 'Домофон 5', adminNote: '', quote: { total: 16800 } });
    expect(detail.photos).toHaveLength(1);

    const photo = await app.request(`/api/admin/orders/${id}/photos/${detail.photos[0]}`, as(cookie));
    expect(photo.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await photo.arrayBuffer()).slice(1, 4)).toEqual(new Uint8Array([0x50, 0x4e, 0x47]));

    const patched = await app.request(`/api/admin/orders/${id}`, send('PATCH', { status: 'confirmed', adminNote: 'Позвонить в 11' }, cookie));
    expect(patched.status).toBe(200);
    const [row] = await sql`select status, admin_note from app.orders where id = ${id}`;
    expect(row).toEqual({ status: 'confirmed', admin_note: 'Позвонить в 11' });
  });

  it('rejects unknown statuses and unknown orders', async () => {
    await placeOrder();
    const cookie = await session();
    const [{ id }] = await sql`select id from app.orders`;
    expect((await app.request(`/api/admin/orders/${id}`, send('PATCH', { status: 'lost' }, cookie))).status).toBe(400);
    expect((await app.request('/api/admin/orders/999999', send('PATCH', { status: 'done' }, cookie))).status).toBe(404);
    expect((await app.request('/api/admin/orders/999999', as(cookie))).status).toBe(404);
  });

  it('does not serve a photo through another order', async () => {
    await placeOrder({ photos: [TINY_PNG] });
    await placeOrder();
    const cookie = await session();
    const [photo] = await sql`select id, order_id from app.order_photos`;
    const [other] = await sql`select id from app.orders where id <> ${photo.order_id}`;
    expect((await app.request(`/api/admin/orders/${other.id}/photos/${photo.id}`, as(cookie))).status).toBe(404);
  });

  it('counts today, 7 and 30 days without cancelled orders', async () => {
    await placeOrder();
    await placeOrder();
    const cookie = await session();
    const [{ id }] = await sql`select id from app.orders order by id limit 1`;
    await app.request(`/api/admin/orders/${id}`, send('PATCH', { status: 'cancelled' }, cookie));
    await sql`insert into app.orders (client_key, customer_name, phone, address, visit_date, time_slot, quote, total, created_at)
              values (${crypto.randomUUID()}, 'Старый', '77010000000', 'адрес', '2026-01-01', '09:00–12:00', '{}'::jsonb, 1000, now() - interval '20 days')`;
    const stats = await (await app.request('/api/admin/stats', as(cookie))).json();
    expect(stats).toEqual({
      today: { count: 1, sum: 16800 },
      week: { count: 1, sum: 16800 },
      month: { count: 2, sum: 17800 },
    });
  });
});

describe('prices and company', () => {
  it('saves a valid price list that customers then see', async () => {
    const cookie = await session();
    const changed = structuredClone(demoCatalog);
    changed.services[0].prices.std = 777;
    const res = await app.request('/api/admin/catalog', send('PUT', changed, cookie));
    expect(res.status).toBe(200);
    const pub = await (await app.request('/api/catalog')).json();
    expect(pub.catalog.services[0].prices.std).toBe(777);
  });

  it('rejects an invalid price list and says where', async () => {
    const cookie = await session();
    const bad = structuredClone(demoCatalog);
    bad.services[0].categoryId = 'ghost';
    const res = await app.request('/api/admin/catalog', send('PUT', bad, cookie));
    expect(res.status).toBe(400);
    expect((await res.json()).fields).toEqual(['services.0.categoryId']);
  });

  it('saves company details but keeps the logo version under server control', async () => {
    const cookie = await session();
    const res = await app.request('/api/admin/company', send('PUT', { ...demoCompany, name: 'Чистый дом', logoVersion: 99 }, cookie));
    expect(res.status).toBe(200);
    const pub = await (await app.request('/api/catalog')).json();
    expect(pub.company).toMatchObject({ name: 'Чистый дом', logoVersion: null });
    expect((await app.request('/api/admin/company', send('PUT', { ...demoCompany, accent: 'red' }, cookie))).status).toBe(400);
  });

  it('requires a session for every change', async () => {
    expect((await app.request('/api/admin/catalog', json(demoCatalog, {}))).status).toBe(401);
    expect((await app.request('/api/admin/orders')).status).toBe(401);
  });
});

describe('logo, icons and manifest', () => {
  it('uses the company name and default icons before a logo is uploaded', async () => {
    const m = await (await app.request('/api/manifest.webmanifest')).json();
    expect(m).toMatchObject({ name: 'Тазала', start_url: '/', scope: '/', display: 'standalone' });
    expect(m.icons[0].src).toBe('/icons/icon-192.png');
    const admin = await (await app.request('/api/manifest.webmanifest?app=admin')).json();
    expect(admin).toMatchObject({ start_url: '/admin/', scope: '/admin/', id: '/admin/' });
  });

  it('stores the logo and icons, bumps the version and points the manifest at them', async () => {
    const cookie = await session();
    const body = { logo: TINY_PNG, icons: { '192': TINY_PNG, '512': TINY_PNG, '180': TINY_PNG } };
    expect((await app.request('/api/admin/logo', send('POST', body, cookie))).status).toBe(200);
    const pub = await (await app.request('/api/catalog')).json();
    expect(pub.company.logoVersion).toBe(1);
    const asset = await app.request('/api/asset/icon-512?v=1');
    expect(asset.headers.get('content-type')).toBe('image/png');
    expect(asset.headers.get('cache-control')).toMatch(/immutable/);
    const m = await (await app.request('/api/manifest.webmanifest')).json();
    expect(m.icons.map((i: { src: string }) => i.src)).toEqual(['/api/asset/icon-192?v=1', '/api/asset/icon-512?v=1']);

    expect((await app.request('/api/admin/logo', send('DELETE', {}, cookie))).status).toBe(200);
    expect((await app.request('/api/asset/logo')).status).toBe(404);
    expect((await (await app.request('/api/catalog')).json()).company.logoVersion).toBeNull();
  });
});
