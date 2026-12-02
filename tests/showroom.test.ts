import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp, type Deps } from '../src/server/app';
import { createAdmin } from '../src/server/auth';
import { migrate, type Sql } from '../src/server/db';
import { setKv } from '../src/server/repo';
import { lastResetPoint } from '../src/server/showroom';
import { demoCatalog, demoCompany } from '../src/shared/demo';
import { freshDb, json, resetData, TINY_PNG, validOrder } from './helpers';

type App = ReturnType<typeof createApp>;

let db: Awaited<ReturnType<typeof freshDb>>;
let sql: Sql;
/** Real time to start with (order dates are checked against it), moved forward by tests. */
let clock = Date.now();

const OWNER = { email: 'owner@example.kz', password: 'correct horse 1' };
const make = (deps: Partial<Deps> = {}) => createApp({ sql, onOrderCreated: () => {}, now: () => new Date(clock), ...deps });

beforeAll(async () => {
  db = await freshDb();
  sql = db.sql;
  await migrate(sql);
});
afterAll(async () => db.drop());
beforeEach(async () => {
  await resetData(sql);
  await createAdmin(sql, OWNER.email, OWNER.password);
  clock = Date.now();
});

let ipSeq = 0;
const freshIp = () => {
  ipSeq++;
  return `10.77.${(ipSeq >> 8) & 255}.${ipSeq & 255}`;
};
const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0];
const get = (cookie: string) => ({ headers: { cookie } });
const send = (method: string, body: unknown, cookie: string) => ({
  method,
  headers: { 'content-type': 'application/json', cookie },
  body: JSON.stringify(body),
});

async function demoSession(app: App, ip = freshIp()): Promise<string> {
  const res = await app.request('/api/admin/demo-login', json({}, { 'x-forwarded-for': ip }));
  expect(res.status).toBe(200);
  return cookieOf(res);
}
async function ownerSession(app: App): Promise<string> {
  const res = await app.request('/api/admin/login', json(OWNER, { 'x-forwarded-for': freshIp() }));
  expect(res.status).toBe(200);
  return cookieOf(res);
}
/** The demo menu with a cheaper small Margherita. */
function cheaperPizza() {
  const menu = structuredClone(demoCatalog);
  menu.dishes[0].variants[0].price = 1999;
  return menu;
}
const placeOrder = (app: App) => app.request('/api/orders', json(validOrder(), { 'x-forwarded-for': freshIp() }));
const orderCount = async () => Number((await sql`select count(*)::int as n from app.orders`)[0].n);

/** What the demo cabinet may do: look after orders, prices, company details and the logo. Everything else is refused. */
const DEMO_ALLOWED = [
  'GET /api/admin/me',
  'POST /api/admin/logout',
  'GET /api/admin/orders',
  'GET /api/admin/orders/:id',
  'PATCH /api/admin/orders/:id',
  'POST /api/admin/images',
  'GET /api/admin/stats',
  'GET /api/admin/config',
  'PUT /api/admin/catalog',
  'PUT /api/admin/company',
  'POST /api/admin/logo',
  'DELETE /api/admin/logo',
  'POST /api/admin/demo/reset',
];
/** Open without a session on purpose. */
const PUBLIC_ADMIN = ['POST /api/admin/login', 'GET /api/admin/demo', 'POST /api/admin/demo-login'];

describe('a real company (showroom off)', () => {
  it('has no demo cabinet', async () => {
    const app = make();
    expect(await (await app.request('/api/admin/demo')).json()).toEqual({ available: false });
    expect((await app.request('/api/admin/demo-login', json({}))).status).toBe(404);
    const owner = await ownerSession(app);
    expect((await app.request('/api/admin/demo/reset', send('POST', {}, owner))).status).toBe(404);
    expect(await (await app.request('/api/admin/me', get(owner))).json()).toEqual({ email: OWNER.email, totp: false, demo: false, showroom: false });
  });

  it('never wipes anything at night', async () => {
    const app = make();
    expect((await placeOrder(app)).status).toBe(201);
    clock = lastResetPoint(new Date(clock)).getTime() + 86_400_000 + 60_000;
    await app.request('/api/catalog');
    clock += 86_400_000;
    await app.request('/api/catalog');
    expect(await orderCount()).toBe(1);
  });
});

describe('showroom', () => {
  it('opens a demo cabinet without a password, for one day', async () => {
    const app = make({ showroom: true });
    expect(await (await app.request('/api/admin/demo')).json()).toEqual({ available: true });
    const res = await app.request('/api/admin/demo-login', json({}, { 'x-forwarded-for': freshIp() }));
    expect(res.status).toBe(200);
    const cookie = res.headers.get('set-cookie') ?? '';
    expect(cookie).toMatch(/^sid=[A-Za-z0-9_-]{43};/);
    expect(cookie).toMatch(/Max-Age=86400/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(await (await app.request('/api/admin/me', get(cookieOf(res)))).json()).toEqual({ email: 'demo', totp: false, demo: true, showroom: true });
    // The demo account has no password at all.
    for (const password of ['', 'demo', 'correct horse 1']) {
      expect((await app.request('/api/admin/login', json({ email: 'demo', password }, { 'x-forwarded-for': freshIp() }))).status).toBe(401);
    }
  });

  it('lets the demo cabinet work with orders, prices, company details and the logo', async () => {
    const app = make({ showroom: true });
    const cookie = await demoSession(app);
    expect((await placeOrder(app)).status).toBe(201);
    const list = await (await app.request('/api/admin/orders', get(cookie))).json();
    expect(list.orders).toHaveLength(1);
    const id = list.orders[0].id;
    expect((await app.request(`/api/admin/orders/${id}`, get(cookie))).status).toBe(200);
    expect((await app.request(`/api/admin/orders/${id}`, send('PATCH', { status: 'cooking', adminNote: 'перезвонить', paid: true }, cookie))).status).toBe(200);
    expect((await app.request('/api/admin/stats', get(cookie))).status).toBe(200);
    expect((await app.request('/api/admin/catalog', send('PUT', cheaperPizza(), cookie))).status).toBe(200);
    expect((await app.request('/api/admin/company', send('PUT', { ...demoCompany, name: 'Вкусный дом' }, cookie))).status).toBe(200);
    const icons = { '192': TINY_PNG, '512': TINY_PNG, '180': TINY_PNG };
    expect((await app.request('/api/admin/logo', send('POST', { logo: TINY_PNG, icons }, cookie))).status).toBe(200);
    expect((await app.request('/api/admin/logo', send('DELETE', {}, cookie))).status).toBe(200);
    expect((await app.request('/api/admin/images', send('POST', { image: TINY_PNG }, cookie))).status).toBe(200);
  });

  it("refuses the demo cabinet everything that touches the owner's account, devices or notifications", async () => {
    const app = make({ showroom: true });
    const cookie = await demoSession(app);
    const routes = app.routes.filter((r) => r.path.startsWith('/api/admin/') && r.method !== 'ALL');
    const keys = routes.map((r) => `${r.method} ${r.path.replace(/\{[^}]*\}/g, '')}`);
    expect(keys).toContain('POST /api/admin/password');
    let refused = 0;
    for (const [i, r] of routes.entries()) {
      const key = keys[i];
      if (DEMO_ALLOWED.includes(key) || PUBLIC_ADMIN.includes(key)) continue;
      const path = r.path.replace(/:\w+(\{[^}]*\})?/g, '1');
      const res = await app.request(path, r.method === 'GET' ? get(cookie) : send(r.method, {}, cookie));
      expect(res.status, key).toBe(403);
      expect(await res.json(), key).toEqual({ error: 'demo' });
      refused++;
    }
    expect(refused).toBeGreaterThanOrEqual(11);
    // The demo cabinet stays signed in and the owner keeps every power.
    expect((await app.request('/api/admin/me', get(cookie))).status).toBe(200);
    const owner = await ownerSession(app);
    expect((await app.request('/api/admin/sessions/revoke-others', send('POST', {}, owner))).status).toBe(200);
  });

  it("does not show the owner's Telegram bot, chats or link to the demo cabinet", async () => {
    const app = make({ showroom: true });
    await setKv(sql, 'telegram', { token: 'bot-token-value', botUsername: 'owner_orders_bot', linkCode: 'linkcode123', chats: [{ id: 42, title: 'Айгуль Н.' }] });
    const demo = await (await app.request('/api/admin/config', get(await demoSession(app)))).text();
    expect(JSON.parse(demo).telegram).toEqual({ connected: false, botUsername: null, chats: [], linkUrl: null });
    for (const secret of ['bot-token-value', 'owner_orders_bot', 'linkcode123', 'Айгуль Н.']) expect(demo).not.toContain(secret);
    const owner = await (await app.request('/api/admin/config', get(await ownerSession(app)))).json();
    expect(owner.telegram.botUsername).toBe('owner_orders_bot');
  });

  it('goes back to the sample every night at 04:00 Kazakhstan time', async () => {
    const app = make({ showroom: true });
    await setKv(sql, 'telegram', { token: 't', botUsername: 'owner_orders_bot', linkCode: 'c', chats: [] });
    const owner = await ownerSession(app);
    const demo = await demoSession(app);
    expect((await placeOrder(app)).status).toBe(201);
    expect((await placeOrder(app)).status).toBe(201);
    await app.request('/api/admin/catalog', send('PUT', cheaperPizza(), demo));
    await app.request('/api/admin/company', send('PUT', { ...demoCompany, name: 'Вкусный дом' }, demo));
    await app.request('/api/admin/logo', send('POST', { logo: TINY_PNG, icons: { '192': TINY_PNG, '512': TINY_PNG, '180': TINY_PNG } }, demo));

    const next = lastResetPoint(new Date(clock)).getTime() + 86_400_000;
    clock = next - 60_000;
    await app.request('/api/catalog');
    expect(await orderCount()).toBe(2);

    clock = next + 60_000;
    const after = await (await app.request('/api/catalog')).json();
    expect(await orderCount()).toBe(0);
    expect(after.catalog.dishes[0].variants[0].price).toBe(demoCatalog.dishes[0].variants[0].price);
    expect(after.company).toMatchObject({ name: demoCompany.name, logoVersion: null });
    expect((await app.request('/api/asset/logo')).status).toBe(404);
    // The sample menu keeps real opening hours; open it around the clock again to place an order now.
    await setKv(sql, 'catalog', { ...demoCatalog, hours: { ...demoCatalog.hours, open: '00:00', close: '00:00' } });
    expect(await (await placeOrder(app)).json()).toMatchObject({ number: 1001 });

    // The owner's account, sessions and notification settings stay.
    expect((await app.request('/api/admin/me', get(owner))).status).toBe(200);
    const config = await (await app.request('/api/admin/config', get(owner))).json();
    expect(config.telegram.botUsername).toBe('owner_orders_bot');

    // Once a night: later the same day nothing is wiped again.
    clock = next + 3_600_000;
    await app.request('/api/catalog');
    expect(await orderCount()).toBe(1);
  });

  it('can be reset by hand from the cabinet', async () => {
    const app = make({ showroom: true });
    const demo = await demoSession(app);
    await placeOrder(app);
    await app.request('/api/admin/company', send('PUT', { ...demoCompany, name: 'Вкусный дом' }, demo));
    const res = await app.request('/api/admin/demo/reset', send('POST', {}, demo));
    expect(res.status).toBe(200);
    expect(await orderCount()).toBe(0);
    expect((await (await app.request('/api/catalog')).json()).company.name).toBe(demoCompany.name);
  });

  it('limits demo sign-ins from one address', async () => {
    const app = make({ showroom: true, limits: { demoLoginsPerIp: 3 } });
    for (let i = 0; i < 3; i++) await demoSession(app, '10.88.0.1');
    expect((await app.request('/api/admin/demo-login', json({}, { 'x-forwarded-for': '10.88.0.1' }))).status).toBe(429);
    expect((await app.request('/api/admin/demo-login', json({}, { 'x-forwarded-for': '10.88.0.2' }))).status).toBe(200);
  });
});

describe('reset time', () => {
  it('is 04:00 in Kazakhstan (23:00 UTC the day before)', () => {
    expect(lastResetPoint(new Date('2026-11-28T22:59:00Z')).toISOString()).toBe('2026-11-27T23:00:00.000Z');
    expect(lastResetPoint(new Date('2026-11-28T23:00:00Z')).toISOString()).toBe('2026-11-28T23:00:00.000Z');
    expect(lastResetPoint(new Date('2026-11-29T12:00:00Z')).toISOString()).toBe('2026-11-28T23:00:00.000Z');
  });
});
