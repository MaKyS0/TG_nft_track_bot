import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app';
import { createAdmin } from '../src/server/auth';
import { b64url } from '../src/server/b64';
import { migrate, type Sql } from '../src/server/db';
import { setKv } from '../src/server/repo';
import { freshDb, json, resetData, validOrder } from './helpers';

let db: Awaited<ReturnType<typeof freshDb>>;
let sql: Sql;

interface Call {
  url: string;
  init: RequestInit;
}

/** A fake network: records every request and answers with `respond`. */
function fakeFetch(respond: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fn = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    return respond(url, init);
  }) as typeof fetch;
  return { fn, calls };
}

function setup(respond: Parameters<typeof fakeFetch>[0]) {
  const net = fakeFetch(respond);
  const pending: Promise<unknown>[] = [];
  const app = createApp({ sql, fetch: net.fn, defer: (p) => pending.push(p) });
  return { app, net, settle: () => Promise.all(pending) };
}

const tgOk = (result: unknown) => new Response(JSON.stringify({ ok: true, result }), { headers: { 'content-type': 'application/json' } });

async function fakeBrowserSubscription(endpoint: string) {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const p256dh = b64url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)));
  return { endpoint, keys: { p256dh, auth: b64url(crypto.getRandomValues(new Uint8Array(16))) } };
}

beforeAll(async () => {
  db = await freshDb();
  sql = db.sql;
  await migrate(sql);
});
afterAll(async () => db.drop());
beforeEach(async () => {
  await resetData(sql);
  await createAdmin(sql, 'owner@example.kz', 'correct horse 1');
});

async function cookieFor(app: ReturnType<typeof createApp>) {
  const res = await app.request('/api/admin/login', json({ email: 'owner@example.kz', password: 'correct horse 1' }));
  return (res.headers.get('set-cookie') ?? '').split(';')[0];
}

describe('new order notifications', () => {
  it('sends the order to every linked Telegram chat', async () => {
    await setKv(sql, 'telegram', { token: 'T0KEN', botUsername: 'tazala_bot', linkCode: 'abc', chats: [{ id: 111, title: 'Владелец' }, { id: 222, title: 'Менеджер' }] });
    const { app, net, settle } = setup(() => tgOk({ message_id: 1 }));
    await app.request('/api/orders', json(validOrder(), { 'x-forwarded-for': '10.0.0.5' }));
    await settle();
    const sends = net.calls.filter((c) => c.url === 'https://api.telegram.org/botT0KEN/sendMessage');
    expect(sends.map((c) => JSON.parse(String(c.init.body)).chat_id)).toEqual([111, 222]);
    const msg = JSON.parse(String(sends[0].init.body));
    expect(msg.parse_mode).toBe('HTML');
    for (const part of [
      '№1001', '8 900 ₸', 'Наличные, сдача с 10 000 ₸', 'Доставка, Центр', 'как можно скорее', 'Айгуль', '+7 701 123 45 67',
      'ул. Абая 10, кв. 5, подъезд 2', '1 × Бешбармак', '1 × Маргарита, 40 см (+ двойной сыр)', 'Доставка: 600 ₸', 'Домофон 5',
    ]) {
      expect(msg.text).toContain(part);
    }
  });

  it('describes a pickup for later paid by Kaspi', async () => {
    await setKv(sql, 'telegram', { token: 'T', botUsername: 'b', linkCode: 'c', chats: [{ id: 1, title: 'x' }] });
    const { app, net, settle } = setup(() => tgOk({}));
    const order = validOrder({ fulfilment: 'pickup', zoneId: null, payment: 'kaspi', changeFrom: null });
    order.customer.address = '';
    await app.request('/api/orders', json(order, { 'x-forwarded-for': '10.0.0.9' }));
    await settle();
    const text = JSON.parse(String(net.calls[0].init.body)).text as string;
    expect(text).toContain('Самовывоз');
    expect(text).toContain('Kaspi перевод');
    expect(text).not.toContain('Доставка');
  });

  it('escapes HTML that customers type', async () => {
    await setKv(sql, 'telegram', { token: 'T', botUsername: 'b', linkCode: 'c', chats: [{ id: 1, title: 'x' }] });
    const { app, net, settle } = setup(() => tgOk({}));
    const order = validOrder();
    order.customer.name = '<b>Хакер</b> & Co';
    await app.request('/api/orders', json(order, { 'x-forwarded-for': '10.0.0.6' }));
    await settle();
    const text = JSON.parse(String(net.calls[0].init.body)).text as string;
    expect(text).toContain('&lt;b&gt;Хакер&lt;/b&gt; &amp; Co');
    expect(text).not.toContain('<b>Хакер');
  });

  it('pushes to every subscription and forgets the ones the push service reports gone', async () => {
    const alive = await fakeBrowserSubscription('https://push.example.com/alive');
    const gone = await fakeBrowserSubscription('https://push.example.com/gone');
    const { app, net, settle } = setup((url) => new Response(null, { status: url.endsWith('/gone') ? 410 : 201 }));
    const cookie = await cookieFor(app);
    for (const s of [alive, gone]) {
      const r = await app.request('/api/admin/push/subscribe', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(s) });
      expect(r.status).toBe(200);
    }
    await app.request('/api/orders', json(validOrder(), { 'x-forwarded-for': '10.0.0.7' }));
    await settle();

    const push = net.calls.find((c) => c.url === alive.endpoint);
    const headers = new Headers(push?.init.headers);
    expect(headers.get('content-encoding')).toBe('aes128gcm');
    expect(headers.get('urgency')).toBe('high');
    expect(Number(headers.get('ttl'))).toBeGreaterThan(0);
    expect(headers.get('authorization')).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]{87}$/);
    expect((push?.init.body as Uint8Array).length).toBeGreaterThan(86);

    const left = await sql`select endpoint from app.push_subscriptions`;
    expect(left.map((r) => r.endpoint)).toEqual([alive.endpoint]);
  });

  it('still pushes when Telegram is down', async () => {
    await setKv(sql, 'telegram', { token: 'T', botUsername: 'b', linkCode: 'c', chats: [{ id: 1, title: 'x' }] });
    const sub = await fakeBrowserSubscription('https://push.example.com/one');
    const { app, net, settle } = setup((url) => {
      if (url.includes('telegram')) throw new Error('network down');
      return new Response(null, { status: 201 });
    });
    const cookie = await cookieFor(app);
    await app.request('/api/admin/push/subscribe', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(sub) });
    await app.request('/api/orders', json(validOrder(), { 'x-forwarded-for': '10.0.0.8' }));
    await settle();
    expect(net.calls.some((c) => c.url === sub.endpoint)).toBe(true);
  });
});

describe('connecting Telegram', () => {
  it('checks the bot token, links the chat that sent /start with the code, and hides the token', async () => {
    let code = '';
    const { app, net } = setup((url) => {
      if (url.endsWith('/getMe')) return tgOk({ id: 9, is_bot: true, username: 'tazala_bot' });
      if (url.endsWith('/getUpdates')) {
        return tgOk([
          { update_id: 1, message: { text: '/start wrongcode', chat: { id: 7, type: 'private', first_name: 'Чужой' } } },
          { update_id: 2, message: { text: `/start ${code}`, chat: { id: 42, type: 'private', first_name: 'Айгуль' } } },
        ]);
      }
      return tgOk({ message_id: 1 });
    });
    const cookie = await cookieFor(app);
    const headers = { 'content-type': 'application/json', cookie };

    const connect = await (await app.request('/api/admin/telegram', { method: 'POST', headers, body: JSON.stringify({ token: '123:ABC' }) })).json();
    expect(connect.botUsername).toBe('tazala_bot');
    code = new URL(connect.linkUrl).searchParams.get('start') ?? '';
    expect(connect.linkUrl).toBe(`https://t.me/tazala_bot?start=${code}`);
    expect(code).toMatch(/^[A-Za-z0-9]{10,}$/);

    const link = await (await app.request('/api/admin/telegram/link', { method: 'POST', headers, body: '{}' })).json();
    expect(link.chats).toEqual([{ id: 42, title: 'Айгуль' }]);
    expect(net.calls.some((c) => c.url.endsWith('/sendMessage') && JSON.parse(String(c.init.body)).chat_id === 42)).toBe(true);

    const config = await (await app.request('/api/admin/config', { headers: { cookie } })).json();
    expect(config.telegram).toEqual({ connected: true, botUsername: 'tazala_bot', chats: [{ id: 42, title: 'Айгуль' }], linkUrl: connect.linkUrl });
    expect(JSON.stringify(config)).not.toContain('123:ABC');
  });

  it('reports a token Telegram rejects', async () => {
    const { app } = setup(() => new Response(JSON.stringify({ ok: false, description: 'Unauthorized' }), { status: 401 }));
    const cookie = await cookieFor(app);
    const res = await app.request('/api/admin/telegram', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ token: 'bad' }) });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'telegram', message: 'Unauthorized' });
  });

  it('says when nobody has pressed Start yet', async () => {
    const { app } = setup((url) => (url.endsWith('/getMe') ? tgOk({ username: 'b' }) : tgOk([])));
    const cookie = await cookieFor(app);
    const headers = { 'content-type': 'application/json', cookie };
    await app.request('/api/admin/telegram', { method: 'POST', headers, body: JSON.stringify({ token: '1:A' }) });
    const res = await app.request('/api/admin/telegram/link', { method: 'POST', headers, body: '{}' });
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe('no_start');
  });
});
