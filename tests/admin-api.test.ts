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
    expect(body.counts).toEqual({ new: 2, cooking: 0, delivering: 0, ready: 0, done: 0, cancelled: 0 });
    expect(body.orders[0]).toMatchObject({
      status: 'new', customerName: 'Айгуль', phone: '77011234567', fulfilment: 'delivery', zone: 'Центр', when: null, payment: 'cash', paid: false, total: 8900,
    });
    expect(body.orders[0].lines).toEqual([
      { name: { ru: 'Бешбармак', kk: 'Бешбармақ' }, variant: null, addons: [], qty: 1 },
      { name: { ru: 'Маргарита', kk: 'Маргарита' }, variant: { id: 's40', name: { ru: '40 см', kk: '40 см' }, price: 3900 }, addons: [{ id: 'cheese', name: { ru: 'Двойной сыр', kk: 'Қос ірімшік' }, amount: 500 }], qty: 1 },
    ]);
  });

  it('filters by status', async () => {
    await placeOrder();
    const cookie = await session();
    expect((await (await app.request('/api/admin/orders?status=done', as(cookie))).json()).orders).toEqual([]);
    expect((await (await app.request('/api/admin/orders?status=new', as(cookie))).json()).orders).toHaveLength(1);
  });

  it('shows the full order and moves it through cooking, delivery and payment', async () => {
    await placeOrder();
    const cookie = await session();
    const [{ id }] = await sql`select id from app.orders`;
    const detail = await (await app.request(`/api/admin/orders/${id}`, as(cookie))).json();
    expect(detail).toMatchObject({ number: 1001, comment: 'Домофон 5', adminNote: '', address: 'ул. Абая 10, кв. 5, подъезд 2', changeFrom: 10000, quote: { total: 8900 } });

    for (const status of ['cooking', 'delivering', 'done']) {
      const res = await app.request(`/api/admin/orders/${id}`, send('PATCH', { status }, cookie));
      expect(res.status).toBe(200);
    }
    expect((await app.request(`/api/admin/orders/${id}`, send('PATCH', { paid: true, adminNote: 'Оплатил наличными' }, cookie))).status).toBe(200);
    const [row] = await sql`select status, paid, admin_note from app.orders where id = ${id}`;
    expect(row).toEqual({ status: 'done', paid: true, admin_note: 'Оплатил наличными' });
  });

  it('rejects unknown statuses, empty changes and unknown orders', async () => {
    await placeOrder();
    const cookie = await session();
    const [{ id }] = await sql`select id from app.orders`;
    expect((await app.request(`/api/admin/orders/${id}`, send('PATCH', { status: 'lost' }, cookie))).status).toBe(400);
    expect((await app.request(`/api/admin/orders/${id}`, send('PATCH', { paid: 'yes' }, cookie))).status).toBe(400);
    expect((await app.request(`/api/admin/orders/${id}`, send('PATCH', {}, cookie))).status).toBe(400);
    expect((await app.request('/api/admin/orders/999999', send('PATCH', { status: 'done' }, cookie))).status).toBe(404);
    expect((await app.request('/api/admin/orders/999999', as(cookie))).status).toBe(404);
  });

  it('counts today, 7 and 30 days without cancelled orders', async () => {
    await placeOrder();
    await placeOrder();
    const cookie = await session();
    const [{ id }] = await sql`select id from app.orders order by id limit 1`;
    await app.request(`/api/admin/orders/${id}`, send('PATCH', { status: 'cancelled' }, cookie));
    await sql`insert into app.orders (client_key, track_hash, customer_name, phone, fulfilment, payment, quote, total, created_at)
              values (${crypto.randomUUID()}, ${crypto.randomUUID()}, 'Старый', '77010000000', 'pickup', 'cash', '{}'::jsonb, 1000, now() - interval '20 days')`;
    const stats = await (await app.request('/api/admin/stats', as(cookie))).json();
    expect(stats).toEqual({
      today: { count: 1, sum: 8900 },
      week: { count: 1, sum: 8900 },
      month: { count: 2, sum: 9900 },
    });
  });
});

describe('menu, photos and company', () => {
  it('saves a menu that customers then see', async () => {
    const cookie = await session();
    const changed = structuredClone(demoCatalog);
    changed.dishes[0].variants[0].price = 2777;
    const res = await app.request('/api/admin/catalog', send('PUT', changed, cookie));
    expect(res.status).toBe(200);
    const pub = await (await app.request('/api/catalog')).json();
    expect(pub.catalog.dishes[0].variants[0].price).toBe(2777);
  });

  it('rejects an invalid menu and says where', async () => {
    const cookie = await session();
    const bad = structuredClone(demoCatalog);
    bad.dishes[0].categoryId = 'ghost';
    const res = await app.request('/api/admin/catalog', send('PUT', bad, cookie));
    expect(res.status).toBe(400);
    expect((await res.json()).fields).toEqual(['dishes.0.categoryId']);
  });

  it('stores a dish photo, serves it as an inert image and uses it in the menu', async () => {
    const cookie = await session();
    const up = await app.request('/api/admin/images', send('POST', { image: TINY_PNG }, cookie));
    expect(up.status).toBe(200);
    const { url } = await up.json();
    expect(url).toMatch(/^\/api\/img\/\d+$/);
    const img = await app.request(url);
    expect(img.headers.get('content-type')).toBe('image/png');
    expect(img.headers.get('cache-control')).toMatch(/immutable/);
    expect(img.headers.get('content-security-policy')).toContain('sandbox');

    const menu = structuredClone(demoCatalog);
    menu.dishes[0].photo = url;
    expect((await app.request('/api/admin/catalog', send('PUT', menu, cookie))).status).toBe(200);
    expect((await (await app.request('/api/catalog')).json()).catalog.dishes[0].photo).toBe(url);
  });

  it('refuses non-images and oversized photos, and forgets photos no dish uses after a day', async () => {
    const cookie = await session();
    const svg = `data:image/png;base64,${Buffer.from('<svg onload="alert(1)"/>').toString('base64')}`;
    expect((await app.request('/api/admin/images', send('POST', { image: svg }, cookie))).status).toBe(400);
    const big = `data:image/jpeg;base64,${'/9j/'}${'A'.repeat(900_000)}`;
    expect((await app.request('/api/admin/images', send('POST', { image: big }, cookie))).status).toBe(400);

    const used = (await (await app.request('/api/admin/images', send('POST', { image: TINY_PNG }, cookie))).json()).url;
    const unused = (await (await app.request('/api/admin/images', send('POST', { image: TINY_PNG }, cookie))).json()).url;
    const fresh = (await (await app.request('/api/admin/images', send('POST', { image: TINY_PNG }, cookie))).json()).url;
    await sql`update app.images set created_at = now() - interval '2 days' where id in (${Number(used.split('/').pop())}, ${Number(unused.split('/').pop())})`;
    const menu = structuredClone(demoCatalog);
    menu.dishes[0].photo = used;
    await app.request('/api/admin/catalog', send('PUT', menu, cookie));
    expect((await app.request(used)).status).toBe(200);
    expect((await app.request(unused)).status).toBe(404);
    expect((await app.request(fresh)).status).toBe(200); // may be about to be saved into a dish
  });

  it('saves company details but keeps the logo version under server control', async () => {
    const cookie = await session();
    const res = await app.request('/api/admin/company', send('PUT', { ...demoCompany, name: 'Вкусный дом', logoVersion: 99 }, cookie));
    expect(res.status).toBe(200);
    const pub = await (await app.request('/api/catalog')).json();
    expect(pub.company).toMatchObject({ name: 'Вкусный дом', logoVersion: null });
    expect((await app.request('/api/admin/company', send('PUT', { ...demoCompany, accent: 'red' }, cookie))).status).toBe(400);
  });

  it('requires a session for every change', async () => {
    expect((await app.request('/api/admin/catalog', json(demoCatalog, {}))).status).toBe(401);
    expect((await app.request('/api/admin/images', json({ image: TINY_PNG }, {}))).status).toBe(401);
    expect((await app.request('/api/admin/orders')).status).toBe(401);
  });
});

describe('logo, icons and manifest', () => {
  it('uses the company name and default icons before a logo is uploaded', async () => {
    const m = await (await app.request('/api/manifest.webmanifest')).json();
    expect(m).toMatchObject({ name: 'Дастархан', start_url: '/', scope: '/', display: 'standalone' });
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
