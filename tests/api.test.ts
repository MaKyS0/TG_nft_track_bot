import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app';
import { migrate, type Sql } from '../src/server/db';
import { demoCatalog } from '../src/shared/demo';
import { freshDb, json, kzDate, resetData, TINY_PNG, validOrder } from './helpers';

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
beforeEach(async () => resetData(sql));

const postOrder = (body: unknown, ip = '10.0.0.1') => app.request('/api/orders', json(body, { 'x-forwarded-for': ip }));

describe('GET /api/catalog', () => {
  it('seeds the demo price list and company on a fresh install', async () => {
    const res = await app.request('/api/catalog');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.catalog.services).toHaveLength(demoCatalog.services.length);
    expect(body.company.name).toBe('Тазала');
    const rows = await sql`select key from app.kv order by key`;
    expect(rows.map((r) => r.key)).toEqual(['catalog', 'company']);
  });

  it('serves what is stored, not the demo, once the owner has changed prices', async () => {
    const changed = structuredClone(demoCatalog);
    changed.minOrder = 7777;
    await sql`insert into app.kv (key, value) values ('catalog', ${sql.json(changed as never)})`;
    const body = await (await app.request('/api/catalog')).json();
    expect(body.catalog.minOrder).toBe(7777);
  });
});

describe('POST /api/orders', () => {
  it('creates an order priced by the server and stores the snapshot', async () => {
    const res = await postOrder(validOrder());
    expect(res.status).toBe(201);
    // 6 m² wool deep 7800 + stains 1500 + 3 seats × 2500 = 16800
    expect(await res.json()).toMatchObject({ number: 1001, total: 16800 });
    const [row] = await sql`select status, phone, total, city, customer_name, quote->'lines'->0->>'serviceId' as first from app.orders`;
    expect(row).toMatchObject({ status: 'new', phone: '77011234567', total: 16800, city: 'Алматы', customer_name: 'Айгуль', first: 'carpet_wool' });
  });

  it('ignores a total sent by the browser', async () => {
    const res = await postOrder({ ...validOrder(), total: 1, quote: { total: 1 } });
    expect((await res.json()).total).toBe(16800);
  });

  it('numbers orders one after another', async () => {
    await postOrder(validOrder());
    const second = await (await postOrder(validOrder())).json();
    expect(second.number).toBe(1002);
  });

  it('returns the same order for a repeated clientKey', async () => {
    const order = validOrder();
    const first = await (await postOrder(order)).json();
    const again = await postOrder(order);
    expect(again.status).toBe(200);
    expect((await again.json()).number).toBe(first.number);
    const [{ n }] = await sql`select count(*)::int as n from app.orders`;
    expect(n).toBe(1);
  });

  it('rejects a bad phone and names the field', async () => {
    const order = validOrder();
    order.customer.phone = '12345';
    const res = await postOrder(order);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'validation', fields: ['customer.phone'] });
  });

  it('rejects an order without consent to personal data processing', async () => {
    const res = await postOrder(validOrder({ consent: false }));
    expect(res.status).toBe(400);
    expect((await res.json()).fields).toContain('consent');
  });

  it('rejects a slot that is not in the price list', async () => {
    const order = validOrder();
    order.customer.slot = '03:00–04:00';
    expect((await (await postOrder(order)).json()).fields).toEqual(['customer.slot']);
  });

  it('rejects a date in the past or too far ahead', async () => {
    for (const date of ['2020-01-01', kzDate(-2), kzDate(120)]) {
      const order = validOrder();
      order.customer.date = date;
      const res = await postOrder(order);
      expect(res.status).toBe(400);
      expect((await res.json()).fields).toEqual(['customer.date']);
    }
  });

  it('requires a city when the price list has cities', async () => {
    const res = await postOrder(validOrder({ cityId: null }));
    expect((await res.json()).fields).toEqual(['cityId']);
  });

  it('rejects items for removed services with catalog_changed', async () => {
    const order = validOrder({ items: [{ serviceId: 'gone', tariffId: 'std', qty: 1, extras: [] }] });
    const res = await postOrder(order);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'catalog_changed', code: 'unknown_service', index: 0 });
  });

  it('stores up to 3 photos and rejects more', async () => {
    const ok = await postOrder(validOrder({ photos: [TINY_PNG, TINY_PNG] }));
    expect(ok.status).toBe(201);
    const [{ n, count }] = await sql`select count(*)::int as n, max(o.photo_count) as count from app.order_photos p join app.orders o on o.id = p.order_id`;
    expect([n, count]).toEqual([2, 2]);
    const tooMany = await postOrder(validOrder({ photos: [TINY_PNG, TINY_PNG, TINY_PNG, TINY_PNG] }));
    expect(tooMany.status).toBe(400);
  });

  it('rejects oversized photos and non-images', async () => {
    const big = `data:image/jpeg;base64,${'A'.repeat(1_250_000)}`;
    const res = await postOrder(validOrder({ photos: [big] }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('photo_too_large');
    const svg = await postOrder(validOrder({ photos: ['data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='] }));
    expect(svg.status).toBe(400);
  });

  it('rejects a filled honeypot field', async () => {
    const res = await postOrder(validOrder({ website: 'http://spam.example' }));
    expect(res.status).toBe(400);
  });

  it('limits one address to 10 new orders in 10 minutes', async () => {
    const withPhone = (i: number) => {
      const order = validOrder();
      order.customer.phone = `8 701 100 00 ${String(i).padStart(2, '0')}`;
      return order;
    };
    for (let i = 0; i < 10; i++) expect((await postOrder(withPhone(i), '10.9.9.9')).status).toBe(201);
    const blocked = await postOrder(withPhone(10), '10.9.9.9');
    expect(blocked.status).toBe(429);
    expect((await postOrder(withPhone(11), '10.9.9.10')).status).toBe(201);
  });

  it('rejects a body that is not JSON', async () => {
    const res = await app.request('/api/orders', { method: 'POST', headers: { 'content-type': 'text/plain', 'sec-fetch-site': 'same-origin' }, body: 'hello' });
    expect(res.status).toBe(415);
    const broken = await app.request('/api/orders', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"clientKey":' });
    expect(broken.status).toBe(400);
  });
});
