import { type Catalog, catalogSchema, type Company, companySchema } from '../shared/catalog';
import { demoCatalog, demoCompany } from '../shared/demo';
import type { Fulfilment, Payment } from '../shared/constants';
import type { Quote } from '../shared/pricing';
import { b64url, fromB64url } from './b64';
import type { Sql } from './db';

// biome-ignore lint: postgres.js JSON helper takes its own JSON type
const asJson = (sql: Sql, v: unknown) => sql.json(v as any);

export async function getKv<T>(sql: Sql, key: string): Promise<T | undefined> {
  const rows = await sql`select value from app.kv where key = ${key}`;
  return rows[0]?.value as T | undefined;
}

export async function setKv(sql: Sql, key: string, value: unknown): Promise<void> {
  await sql`
    insert into app.kv (key, value, updated_at) values (${key}, ${asJson(sql, value)}, now())
    on conflict (key) do update set value = excluded.value, updated_at = now()`;
}

async function getOrSeed<T>(sql: Sql, key: string, demo: T, parse: (v: unknown) => T): Promise<T> {
  const stored = await getKv<unknown>(sql, key);
  if (stored !== undefined) return parse(stored);
  await sql`insert into app.kv (key, value) values (${key}, ${asJson(sql, demo)}) on conflict (key) do nothing`;
  return parse((await getKv<unknown>(sql, key)) ?? demo);
}

export const getCatalog = (sql: Sql): Promise<Catalog> => getOrSeed(sql, 'catalog', demoCatalog, (v) => catalogSchema.parse(v));
export const getCompany = (sql: Sql): Promise<Company> => getOrSeed(sql, 'company', demoCompany, (v) => companySchema.parse(v));

export interface NewOrder {
  clientKey: string;
  trackHash: string;
  customerName: string;
  phone: string;
  fulfilment: Fulfilment;
  zone: string | null;
  address: string;
  /** null: as soon as possible */
  whenAt: string | null;
  payment: Payment;
  changeFrom: number | null;
  comment: string;
  lang: string;
  quote: Quote;
}

export interface OrderRef {
  id: number;
  number: number;
  total: number;
}

export async function findOrderByClientKey(sql: Sql, clientKey: string): Promise<OrderRef | null> {
  const rows = await sql`select id, number, total from app.orders where client_key = ${clientKey}`;
  return (rows[0] as unknown as OrderRef) ?? null;
}

/** Inserts the order; a concurrent duplicate clientKey returns the existing row. */
export async function insertOrder(sql: Sql, o: NewOrder): Promise<OrderRef & { created: boolean }> {
  const rows = await sql`
    insert into app.orders (client_key, track_hash, customer_name, phone, fulfilment, zone, address, when_at, payment, change_from, comment, lang, quote, total)
    values (${o.clientKey}, ${o.trackHash}, ${o.customerName}, ${o.phone}, ${o.fulfilment}, ${o.zone}, ${o.address}, ${o.whenAt}, ${o.payment},
            ${o.changeFrom}, ${o.comment}, ${o.lang}, ${asJson(sql, o.quote)}, ${o.quote.total})
    on conflict (client_key) do nothing
    returning id, number, total`;
  if (rows.length > 0) return { ...(rows[0] as unknown as OrderRef), created: true };
  const [existing] = await sql`select id, number, total from app.orders where client_key = ${o.clientKey}`;
  return { ...(existing as unknown as OrderRef), created: false };
}

/**
 * The customer's private status link token: HMAC of the order's clientKey with a secret kept in the
 * database, so a retry of the same order gets the same link and the token itself is never stored.
 */
export async function trackToken(sql: Sql, clientKey: string): Promise<string> {
  await sql`insert into app.kv (key, value) values ('track_secret', to_jsonb(${b64url(crypto.getRandomValues(new Uint8Array(32)))}::text)) on conflict (key) do nothing`;
  const secret = await getKv<string>(sql, 'track_secret');
  const key = await crypto.subtle.importKey('raw', fromB64url(secret as string) as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(clientKey))));
}
