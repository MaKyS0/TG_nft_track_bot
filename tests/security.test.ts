import { readFileSync } from 'node:fs';
import { inspect } from 'node:util';
import { Hono } from 'hono';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/server/app';
import { createAdmin, resetTwoFactor } from '../src/server/auth';
import { migrate, type Sql } from '../src/server/db';
import { API_CSP, FILE_CSP, PAGE_CSP, pageHeaders } from '../src/server/headers';
import { redact } from '../src/server/log';
import { demoCatalog } from '../src/shared/demo';
import { clientIp } from '../src/server/ratelimit';
import { base32Decode, totp } from '../src/server/totp';
import { freshDb, json, resetData, TINY_PNG, validOrder } from './helpers';

type App = ReturnType<typeof createApp>;

let db: Awaited<ReturnType<typeof freshDb>>;
let sql: Sql;
let app: App;
/** Reads `clock` instead of the real time, for one-time codes. */
let timed: App;
let clock = Date.UTC(2026, 10, 28, 9, 0, 0);

const OWNER = { email: 'owner@example.kz', password: 'correct horse 1' };

beforeAll(async () => {
  db = await freshDb();
  sql = db.sql;
  await migrate(sql);
  app = createApp({ sql, onOrderCreated: () => {} });
  timed = createApp({ sql, onOrderCreated: () => {}, now: () => new Date(clock) });
});
afterAll(async () => db.drop());
beforeEach(async () => {
  await resetData(sql);
  await createAdmin(sql, OWNER.email, OWNER.password);
});

let ipSeq = 0;
/** A new client address on every call, so per-address limits stay out of the way unless a test wants them. */
const freshIp = () => {
  ipSeq++;
  return `10.${(ipSeq >> 8) & 255}.${ipSeq & 255}.7`;
};

const login = (body: Record<string, unknown>, a: App = app, ip = freshIp()) => a.request('/api/admin/login', json(body, { 'x-forwarded-for': ip }));

async function session(a: App = app, body: Record<string, unknown> = OWNER): Promise<string> {
  const res = await login(body, a);
  expect(res.status).toBe(200);
  return (res.headers.get('set-cookie') ?? '').split(';')[0];
}

const get = (cookie: string) => ({ headers: { cookie } });
const send = (method: string, body: unknown, cookie: string, headers: Record<string, string> = {}) => ({
  method,
  headers: { 'content-type': 'application/json', cookie, ...headers },
  body: JSON.stringify(body),
});

function orderWithPhone(phone: string) {
  const order = validOrder();
  order.customer.phone = phone;
  return order;
}
const postOrder = (body: unknown, a: App = app, ip = freshIp()) => a.request('/api/orders', json(body, { 'x-forwarded-for': ip }));

describe('requests that change data (CSRF)', () => {
  it("refuses a form posted from another site, even when it carries the owner's cookie", async () => {
    const cookie = await session();
    const other = await session();
    const forged = await app.request('/api/admin/sessions/revoke-others', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://evil.example', 'sec-fetch-site': 'cross-site', cookie },
      body: 'x=1',
    });
    expect(forged.status).toBe(403);
    expect((await app.request('/api/admin/me', get(other))).status).toBe(200);
  });

  it('refuses a form that comes without Origin and Sec-Fetch-Site (old browsers)', async () => {
    const res = await app.request('/api/admin/login', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'email=owner%40example.kz&password=correct+horse+1',
    });
    expect(res.status).toBe(403);
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('refuses JSON sent from another site', async () => {
    const cookie = await session();
    const other = await session();
    const res = await app.request('/api/admin/sessions/revoke-others', send('POST', {}, cookie, { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }));
    expect(res.status).toBe(403);
    expect((await app.request('/api/admin/me', get(other))).status).toBe(200);
  });

  it('accepts only JSON bodies for changes, so a plain HTML form cannot change anything', async () => {
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) {
      const res = await app.request('/api/orders', { method: 'POST', headers: { 'content-type': type, 'sec-fetch-site': 'same-origin' }, body: 'a=1' });
      expect(res.status, type).toBe(415);
    }
    const bare = await app.request('/api/admin/logout', { method: 'POST', headers: { 'sec-fetch-site': 'same-origin' } });
    expect(bare.status).toBe(415);
  });

  it('refuses oversized bodies before reading them', async () => {
    const res = await app.request('/api/admin/login', json({ email: 'x@example.kz', password: 'p'.repeat(100_000) }));
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: 'too_large' });
  });
});

describe('sign-in limits', () => {
  it('locks an account after 10 wrong passwords, whatever addresses they come from', async () => {
    for (let i = 0; i < 10; i++) expect((await login({ ...OWNER, password: 'wrong' })).status).toBe(401);
    const res = await login(OWNER);
    expect(res.status).toBe(429);
    expect(res.headers.get('set-cookie')).toBeNull();
    await createAdmin(sql, 'manager@example.kz', 'manager pass 1');
    expect((await login({ email: 'manager@example.kz', password: 'manager pass 1' })).status).toBe(200);
  });

  it('clears the count after a successful sign-in', async () => {
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 9; i++) expect((await login({ ...OWNER, password: 'wrong' })).status).toBe(401);
      expect((await login(OWNER)).status).toBe(200);
    }
  });

  it('answers the same for unknown emails and limits them too, so it does not reveal which emails exist', async () => {
    for (let i = 0; i < 10; i++) {
      const res = await login({ email: 'ghost@example.kz', password: 'x' });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: 'bad_credentials' });
    }
    expect((await login({ email: 'ghost@example.kz', password: 'x' })).status).toBe(429);
  });

  it('counts wrong current passwords in the cabinet, so a stolen session cannot guess the password', async () => {
    const cookie = await session();
    for (let i = 0; i < 10; i++) {
      expect((await app.request('/api/admin/password', send('POST', { current: `guess ${i}`, next: 'new password 2' }, cookie))).status).toBe(403);
    }
    expect((await app.request('/api/admin/password', send('POST', { current: OWNER.password, next: 'new password 2' }, cookie))).status).toBe(429);
    expect((await login(OWNER)).status).toBe(429);
  });
});

describe('order limits', () => {
  it('takes at most 5 orders a day from one phone number, however it is written', async () => {
    const spellings = ['8 701 555 11 22', '+7 701 555 11 22', '87015551122', '7015551122', '+7 (701) 555-11-22'];
    for (const phone of spellings) expect((await postOrder(orderWithPhone(phone))).status, phone).toBe(201);
    expect((await postOrder(orderWithPhone('8 701 555 11 22'))).status).toBe(429);
    expect((await postOrder(orderWithPhone('8 701 555 11 23'))).status).toBe(201);
  });

  it('still answers a retry of an order it already took', async () => {
    const first = validOrder();
    first.customer.phone = '8 702 000 00 01';
    const taken = await (await postOrder(first)).json();
    for (let i = 0; i < 4; i++) await postOrder(orderWithPhone('8 702 000 00 01'));
    expect((await postOrder(orderWithPhone('8 702 000 00 01'))).status).toBe(429);
    const retry = await postOrder(first);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual(taken);
  });

  it('caps orders from everyone together per hour', async () => {
    const capped = createApp({ sql, onOrderCreated: () => {}, limits: { ordersPerHour: 3 } });
    for (let i = 0; i < 3; i++) expect((await postOrder(orderWithPhone(`8 701 600 00 0${i}`), capped)).status).toBe(201);
    expect((await postOrder(orderWithPhone('8 701 600 00 09'), capped)).status).toBe(429);
  });
});

describe('client address', () => {
  const h = (headers: Record<string, string>) => (name: string) => headers[name];

  it('behind our own proxy (Caddy) takes the address the proxy added', () => {
    expect(clientIp('proxy', h({ 'x-forwarded-for': '203.0.113.9' }))).toBe('203.0.113.9');
    expect(clientIp('proxy', h({ 'x-forwarded-for': '198.51.100.1, 203.0.113.9' }))).toBe('203.0.113.9');
    expect(clientIp('proxy', h({}))).toBe('unknown');
  });

  it('on Supabase prefers the customer address Vercel passes on over the shared Vercel address', () => {
    const vercel = '76.76.21.21';
    expect(clientIp('supabase', h({ 'x-vercel-forwarded-for': '203.0.113.9', 'cf-connecting-ip': vercel, 'x-forwarded-for': vercel }))).toBe('203.0.113.9');
    expect(clientIp('supabase', h({ 'cf-connecting-ip': '198.51.100.7', 'x-forwarded-for': '198.51.100.7, 10.0.0.1' }))).toBe('198.51.100.7');
    expect(clientIp('supabase', h({ 'x-forwarded-for': '198.51.100.7, 10.0.0.1' }))).toBe('198.51.100.7');
    expect(clientIp('supabase', h({}))).toBe('unknown');
  });

  it('cuts absurdly long values', () => {
    expect(clientIp('proxy', h({ 'x-forwarded-for': 'x'.repeat(500) })).length).toBeLessThanOrEqual(64);
  });

  it('behind Vercel and Supabase limits each customer separately, not everyone behind the shared Vercel address', async () => {
    const edge = createApp({ sql, onOrderCreated: () => {}, ipSource: 'supabase' });
    const via = (client: string) => ({ 'x-vercel-forwarded-for': client, 'cf-connecting-ip': '76.76.21.21', 'x-forwarded-for': '76.76.21.21' });
    for (let i = 0; i < 10; i++) {
      expect((await edge.request('/api/admin/login', json({ email: `nobody${i}@example.kz`, password: 'x' }, via('203.0.113.1')))).status).toBe(401);
    }
    expect((await edge.request('/api/admin/login', json({ email: 'nobody-x@example.kz', password: 'x' }, via('203.0.113.1')))).status).toBe(429);
    expect((await edge.request('/api/admin/login', json(OWNER, via('203.0.113.2')))).status).toBe(200);
  });
});

describe('access to the cabinet and to orders', () => {
  it('refuses every cabinet endpoint without a valid session', async () => {
    // Sign-in and the showroom's demo entrance are open on purpose (tests/showroom.test.ts covers the demo).
    const open = ['/api/admin/login', '/api/admin/demo', '/api/admin/demo-login'];
    const routes = app.routes.filter((r) => r.path.startsWith('/api/admin/') && r.method !== 'ALL' && !open.includes(r.path));
    expect(routes.length).toBeGreaterThanOrEqual(25);
    for (const r of routes) {
      const path = r.path.replace(/:\w+(\{[^}]*\})?/g, '1');
      const init: RequestInit =
        r.method === 'GET' ? { headers: {} } : { method: r.method, headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, body: '{}' };
      expect((await app.request(path, init)).status, `${r.method} ${path}`).toBe(401);
      const forged = { ...init, headers: { ...(init.headers as Record<string, string>), cookie: `sid=${'A'.repeat(43)}` } };
      expect((await app.request(path, forged)).status, `${r.method} ${path} with a forged cookie`).toBe(401);
    }
  });

  it("gives a customer back only their own order, and no way to read anyone's", async () => {
    const mine = validOrder();
    const a = await (await postOrder(mine)).json();
    const b = await (await postOrder(orderWithPhone('8 701 777 00 00'))).json();
    expect(b.number).not.toBe(a.number);

    // Re-sending my own key returns my order and does not overwrite it.
    const again = await postOrder({ ...mine, customer: { ...mine.customer, name: 'Другое имя' } });
    expect(await again.json()).toEqual(a);
    const [row] = await sql`select customer_name from app.orders where number = ${a.number}`;
    expect(row.customer_name).toBe('Айгуль');

    const [order] = await sql`select id from app.orders where number = ${a.number}`;
    for (const path of ['/api/orders', `/api/orders/${a.number}`, `/api/orders/${order.id}`, '/api/admin/orders', `/api/admin/orders/${order.id}`]) {
      const res = await app.request(path);
      expect([401, 404], path).toContain(res.status);
      expect(await res.text(), path).not.toContain('Айгуль');
    }
  });
});

describe('uploaded files', () => {
  it('serves the logo and dish photos as images that cannot run anything', async () => {
    const cookie = await session();
    const icons = { '192': TINY_PNG, '512': TINY_PNG, '180': TINY_PNG };
    expect((await app.request('/api/admin/logo', send('POST', { logo: TINY_PNG, icons }, cookie))).status).toBe(200);
    const { url } = await (await app.request('/api/admin/images', send('POST', { image: TINY_PNG }, cookie))).json();
    const files = [await app.request('/api/asset/logo'), await app.request(url)];
    for (const res of files) {
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('image/png');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('content-security-policy')).toBe(FILE_CSP);
    }
    expect(FILE_CSP).toContain("default-src 'none'");
    expect(FILE_CSP).toContain('sandbox');
  });

  it('checks the bytes, not the declared type: an SVG or a web page sent as PNG is refused', async () => {
    const cookie = await session();
    const disguised = (s: string) => `data:image/png;base64,${Buffer.from(s).toString('base64')}`;
    const svg = disguised('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
    const html = disguised('<html><script>alert(1)</script></html>');
    const res = await app.request('/api/admin/logo', send('POST', { logo: svg, icons: { '192': html, '512': TINY_PNG, '180': TINY_PNG } }, cookie));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'validation', fields: ['logo', 'icon-192'] });
    expect((await app.request('/api/admin/images', send('POST', { image: html }, cookie))).status).toBe(400);
    expect((await app.request('/api/admin/images', send('POST', { image: svg }, cookie))).status).toBe(400);
    // A dish photo address in the menu can only point at our own photos.
    const menu = structuredClone(demoCatalog);
    menu.dishes[0].photo = 'javascript:alert(1)';
    expect((await app.request('/api/admin/catalog', send('PUT', menu, cookie))).status).toBe(400);
  });
});

async function wrongCode(key: Uint8Array, t: number): Promise<string> {
  const near = new Set(await Promise.all([-30_000, 0, 30_000].map((d) => totp(key, t + d))));
  for (let n = 0; ; n++) {
    const code = String(n).padStart(6, '0');
    if (!near.has(code)) return code;
  }
}

async function turnOn2fa(a: App, cookie: string): Promise<Uint8Array> {
  const setup = await a.request('/api/admin/2fa/setup', send('POST', {}, cookie));
  expect(setup.status).toBe(200);
  const key = base32Decode(((await setup.json()) as { secret: string }).secret);
  const on = await a.request('/api/admin/2fa/enable', send('POST', { password: OWNER.password, code: await totp(key, clock) }, cookie));
  expect(on.status).toBe(200);
  clock += 30_000; // the code just used cannot be used again
  return key;
}

describe('two-step sign-in (TOTP)', () => {
  it('turns on with a code from the authenticator app, then asks for a code at every sign-in', async () => {
    const cookie = await session(timed);
    const setup = await timed.request('/api/admin/2fa/setup', send('POST', {}, cookie));
    expect(setup.status).toBe(200);
    const { secret, uri } = (await setup.json()) as { secret: string; uri: string };
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    const parsed = new URL(uri);
    expect(parsed.protocol).toBe('otpauth:');
    expect(parsed.host).toBe('totp');
    expect(decodeURIComponent(parsed.pathname)).toBe('/Дастархан:owner@example.kz');
    expect(parsed.searchParams.get('secret')).toBe(secret);
    expect(parsed.searchParams.get('issuer')).toBe('Дастархан');
    const key = base32Decode(secret);

    // Not on until confirmed with a code.
    expect(await (await timed.request('/api/admin/me', get(cookie))).json()).toEqual({ email: OWNER.email, totp: false, demo: false, showroom: false });
    expect((await login(OWNER, timed)).status).toBe(200);

    const enable = (body: Record<string, unknown>) => timed.request('/api/admin/2fa/enable', send('POST', body, cookie));
    expect((await enable({ password: OWNER.password, code: await wrongCode(key, clock) })).status).toBe(400);
    expect((await enable({ password: 'wrong', code: await totp(key, clock) })).status).toBe(403);
    expect((await enable({ password: OWNER.password, code: await totp(key, clock) })).status).toBe(200);
    expect(await (await timed.request('/api/admin/me', get(cookie))).json()).toEqual({ email: OWNER.email, totp: true, demo: false, showroom: false });
    clock += 30_000;

    const noCode = await login(OWNER, timed);
    expect(noCode.status).toBe(401);
    expect(await noCode.json()).toEqual({ error: 'totp_required' });
    expect(noCode.headers.get('set-cookie')).toBeNull();

    const bad = await login({ ...OWNER, code: await wrongCode(key, clock) }, timed);
    expect(bad.status).toBe(401);
    expect(await bad.json()).toEqual({ error: 'bad_code' });

    const code = await totp(key, clock);
    const ok = await login({ ...OWNER, code }, timed);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('set-cookie')).toMatch(/^sid=/);

    const replay = await login({ ...OWNER, code }, timed);
    expect(replay.status).toBe(401);
    expect(await replay.json()).toEqual({ error: 'bad_code' });

    clock += 30_000;
    const wrongPassword = await login({ ...OWNER, password: 'nope', code: await totp(key, clock) }, timed);
    expect(await wrongPassword.json()).toEqual({ error: 'bad_credentials' });
  });

  it('signs out other devices when it is turned on', async () => {
    const here = await session(timed);
    const phone = await session(timed);
    const setup = await timed.request('/api/admin/2fa/setup', send('POST', {}, here));
    const key = base32Decode(((await setup.json()) as { secret: string }).secret);
    const on = await timed.request('/api/admin/2fa/enable', send('POST', { password: OWNER.password, code: await totp(key, clock) }, here));
    expect(await on.json()).toEqual({ ok: true, signedOut: 1 });
    expect((await timed.request('/api/admin/me', get(here))).status).toBe(200);
    expect((await timed.request('/api/admin/me', get(phone))).status).toBe(401);
    clock += 30_000;
  });

  it('turns off only with the password and a fresh code', async () => {
    const cookie = await session(timed);
    const key = await turnOn2fa(timed, cookie);
    const off = (body: Record<string, unknown>) => timed.request('/api/admin/2fa/disable', send('POST', body, cookie));
    expect((await off({ password: OWNER.password, code: await wrongCode(key, clock) })).status).toBe(400);
    expect((await off({ password: 'wrong', code: await totp(key, clock) })).status).toBe(403);
    expect((await off({ password: OWNER.password, code: await totp(key, clock) })).status).toBe(200);
    expect(await (await timed.request('/api/admin/me', get(cookie))).json()).toEqual({ email: OWNER.email, totp: false, demo: false, showroom: false });
    expect((await login(OWNER, timed)).status).toBe(200);
  });

  it('counts wrong codes toward the account lock', async () => {
    const cookie = await session(timed);
    const key = await turnOn2fa(timed, cookie);
    const bad = await wrongCode(key, clock);
    for (let i = 0; i < 10; i++) expect((await login({ ...OWNER, code: bad }, timed)).status).toBe(401);
    expect((await login({ ...OWNER, code: await totp(key, clock) }, timed)).status).toBe(429);
  });

  it('never shows the secret again once it is on', async () => {
    const cookie = await session(timed);
    await turnOn2fa(timed, cookie);
    expect((await timed.request('/api/admin/2fa/setup', send('POST', {}, cookie))).status).toBe(409);
    const [{ totp_secret: stored }] = await sql`select totp_secret from app.admins where email = ${OWNER.email}`;
    expect(typeof stored).toBe('string');
    for (const path of ['/api/admin/me', '/api/admin/config']) {
      expect(await (await timed.request(path, get(cookie))).text(), path).not.toContain(stored as string);
    }
  });

  it('can be reset from the server console when the phone is lost', async () => {
    const cookie = await session(timed);
    await turnOn2fa(timed, cookie);
    expect((await login(OWNER, timed)).status).toBe(401);
    expect(await resetTwoFactor(sql, ' Owner@Example.KZ ')).toBe(true);
    expect((await timed.request('/api/admin/me', get(cookie))).status).toBe(401);
    expect((await login(OWNER, timed)).status).toBe(200);
    expect(await resetTwoFactor(sql, 'nobody@example.kz')).toBe(false);
  });
});

describe('errors and logs', () => {
  // Built at runtime so no token-shaped literal sits in the repository.
  const botToken = `${'1234567'}89:${'AA'}${'h'.repeat(33)}`;
  const dbUrl = `postgres://app:${'s3cr3t'}-pass@db.internal:5432/app`;

  it('masks bot tokens and connection strings in log lines', () => {
    expect(redact(`https://api.telegram.org/bot${botToken}/sendMessage`)).toBe('https://api.telegram.org/bot***/sendMessage');
    expect(redact(`token ${botToken} rejected`)).toBe('token *** rejected');
    expect(redact(`connect ${dbUrl}`)).toBe('connect postgres://***@db.internal:5432/app');
  });

  it('answers a bare "server" error and keeps secrets out of the log', async () => {
    const failure = new Error(`connect failed for ${dbUrl}`);
    const broken = Object.assign(async () => {
      throw failure;
    }, { begin: async () => {
      throw failure;
    } }) as unknown as Sql;
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = await createApp({ sql: broken }).request('/api/catalog');
      expect(res.status).toBe(500);
      expect(await res.text()).toBe('{"error":"server"}');
      const logged = spy.mock.calls.flat().map((x) => (typeof x === 'string' ? x : inspect(x, { depth: 5, showHidden: true }))).join('\n');
      expect(logged).toContain('connect failed');
      expect(logged).not.toContain('s3cr3t');
    } finally {
      spy.mockRestore();
    }
  });

  it('does not echo a bot token when Telegram cannot be reached (Deno puts the URL in the error)', async () => {
    const offline = createApp({
      sql,
      onOrderCreated: () => {},
      fetch: async (input) => {
        throw new TypeError(`error sending request for url (${String(input)}): connection refused`);
      },
    });
    const cookie = await session(offline);
    const res = await offline.request('/api/admin/telegram', send('POST', { token: botToken }, cookie));
    expect(res.status).toBe(400);
    const text = await res.text();
    expect(text).toContain('connection refused');
    expect(text).not.toContain(botToken.split(':')[1]);
  });
});

describe('security headers', () => {
  it('API answers forbid framing and carry a deny-all policy', async () => {
    for (const path of ['/api/catalog', '/api/nothing-here']) {
      const res = await app.request(path);
      expect(res.headers.get('content-security-policy'), path).toBe(API_CSP);
      expect(res.headers.get('x-frame-options'), path).toBe('DENY');
      expect(res.headers.get('x-content-type-options'), path).toBe('nosniff');
    }
  });

  it('pages get a strict policy: own scripts only, no plugins, no framing', async () => {
    expect(PAGE_CSP).toMatch(/script-src 'self'(;|$)/);
    expect(PAGE_CSP).toContain("frame-ancestors 'none'");
    expect(PAGE_CSP).toContain("object-src 'none'");
    expect(PAGE_CSP).not.toMatch(/unsafe-(inline|eval)/);
    const page = new Hono();
    page.use('*', pageHeaders());
    page.get('/', (c) => c.html('<p>hi</p>'));
    const res = await page.request('/');
    expect(res.headers.get('content-security-policy')).toBe(PAGE_CSP);
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('uses the same page policy on Vercel and behind Caddy, and the temporary header probe is gone', () => {
    const vercel = JSON.parse(readFileSync('vercel.json', 'utf8')) as {
      rewrites: { source: string }[];
      headers: { source: string; headers: { key: string; value: string }[] }[];
    };
    const value = (key: string) =>
      vercel.headers.flatMap((h) => h.headers).find((h) => h.key.toLowerCase() === key.toLowerCase())?.value;
    expect(value('Content-Security-Policy')).toBe(PAGE_CSP);
    expect(value('X-Frame-Options')).toBe('DENY');
    expect(vercel.rewrites.map((r) => r.source)).not.toContain('/__headers');
    const caddy = readFileSync('deploy/Caddyfile', 'utf8');
    expect(caddy).toContain(`Content-Security-Policy "${PAGE_CSP}"`);
    expect(caddy).toContain('X-Frame-Options "DENY"');
    expect(caddy).toMatch(/Strict-Transport-Security "max-age=\d{8}/);
  });
});
