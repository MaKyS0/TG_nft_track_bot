import postgres from 'postgres';
import { createSql, type Sql } from '../src/server/db';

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

export async function resetData(sql: Sql) {
  await sql.unsafe(
    'truncate app.orders, app.order_photos, app.kv, app.assets, app.rate_limits, app.push_subscriptions, app.sessions, app.admins restart identity cascade',
  );
  await sql.unsafe(`select setval('app.order_number_seq', 1001, false)`);
}

export function json(body: unknown, headers: Record<string, string> = {}): RequestInit {
  return { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) };
}

/** A local date `days` from today as YYYY-MM-DD (UTC+5, like the server). */
export function kzDate(days = 1): string {
  return new Date(Date.now() + 5 * 3600_000 + days * 86400_000).toISOString().slice(0, 10);
}

export function validOrder(overrides: Record<string, unknown> = {}) {
  return {
    clientKey: crypto.randomUUID(),
    lang: 'ru',
    cityId: 'almaty',
    items: [
      { serviceId: 'carpet_wool', tariffId: 'deep', length: 3, width: 2, extras: ['stains'] },
      { serviceId: 'sofa_straight', tariffId: 'std', qty: 3 },
    ],
    options: [],
    customer: {
      name: 'Айгуль',
      phone: '8 701 123 45 67',
      address: 'Алматы, ул. Абая 10, кв. 5',
      date: kzDate(1),
      slot: '12:00–15:00',
      comment: 'Домофон 5',
    },
    photos: [],
    consent: true,
    website: '',
    ...overrides,
  };
}

/** A real 1×1 PNG as a data URL. */
export const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
