import postgres from 'postgres';
import { createSql, type Sql } from '../src/server/db';
import { setKv } from '../src/server/repo';
import { demoCatalog } from '../src/shared/demo';

const BASE = process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres';

/** A throwaway database per test file, dropped in afterAll. */
export async function freshDb(): Promise<{ sql: Sql; url: string; drop: () => Promise<void> }> {
  const name = `cleaning_test_${process.pid}_${Date.now()}`;
  const admin = postgres(BASE, { max: 1, onnotice: () => {} });
  await admin.unsafe(`create database ${name}`);
  await admin.end();
  const url = BASE.replace(/\/[^/]*$/, `/${name}`);
  const sql = createSql(url, 3);
  return {
    sql,
    url,
    async drop() {
      await sql.end();
      const a = postgres(BASE, { max: 1, onnotice: () => {} });
      await a.unsafe(`drop database if exists ${name} with (force)`);
      await a.end();
    },
  };
}

/**
 * Empties every table. The menu is the demo one, open around the clock, so tests do not depend on the
 * time of day they run at.
 */
export async function resetData(sql: Sql) {
  await sql.unsafe(
    'truncate app.orders, app.images, app.kv, app.assets, app.rate_limits, app.push_subscriptions, app.sessions, app.admins restart identity cascade',
  );
  await sql.unsafe(`select setval('app.order_number_seq', 1001, false)`);
  await setKv(sql, 'catalog', { ...demoCatalog, hours: { ...demoCatalog.hours, open: '00:00', close: '00:00' } });
}

export function json(body: unknown, headers: Record<string, string> = {}): RequestInit {
  return { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) };
}

/**
 * A delivery to the centre, as soon as possible, cash: besbarmak 3 900 + Margherita 40 cm 3 900 with
 * double cheese 500 = 8 300, delivery 600, total 8 900.
 */
export function validOrder(overrides: Record<string, unknown> = {}) {
  return {
    clientKey: crypto.randomUUID(),
    lang: 'ru',
    items: [
      { dishId: 'beshbarmak', qty: 1 },
      { dishId: 'margarita', variantId: 's40', addons: ['cheese'], qty: 1 },
    ],
    fulfilment: 'delivery',
    zoneId: 'center',
    services: [],
    when: 'asap',
    payment: 'cash',
    changeFrom: 10000,
    customer: { name: 'Айгуль', phone: '8 701 123 45 67', address: 'ул. Абая 10, кв. 5, подъезд 2', comment: 'Домофон 5' },
    consent: true,
    website: '',
    ...overrides,
  };
}

/** The same order with another phone number (orders per phone are limited). */
export function orderWithPhone(phone: string, overrides: Record<string, unknown> = {}) {
  const order = validOrder(overrides);
  return { ...order, customer: { ...order.customer, phone } };
}

/** A real 1×1 PNG as a data URL. */
export const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
