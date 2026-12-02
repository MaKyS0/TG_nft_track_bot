import { type Catalog, catalogSchema, type Company, companySchema } from '../shared/catalog';
import { demoCatalog, demoCompany } from '../shared/demo';
import type { Quote } from '../shared/pricing';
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
  customerName: string;
  phone: string;
  cityId: string | null;
  city: string | null;
  address: string;
  date: string;
  slot: string;
  comment: string;
  lang: string;
  quote: Quote;
  photos: { mime: string; data: Uint8Array }[];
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

/** Inserts the order and its photos in one transaction; a concurrent duplicate clientKey returns the existing row. */
export async function insertOrder(sql: Sql, o: NewOrder): Promise<OrderRef & { created: boolean }> {
  return sql.begin(async (tx) => {
    const rows = await tx`
      insert into app.orders (client_key, customer_name, phone, city_id, city, address, visit_date, time_slot, comment, lang, quote, total, photo_count)
      values (${o.clientKey}, ${o.customerName}, ${o.phone}, ${o.cityId}, ${o.city}, ${o.address}, ${o.date}, ${o.slot}, ${o.comment},
              ${o.lang}, ${asJson(tx as unknown as Sql, o.quote)}, ${o.quote.total}, ${o.photos.length})
      on conflict (client_key) do nothing
      returning id, number, total`;
    if (rows.length === 0) {
      const [existing] = await tx`select id, number, total from app.orders where client_key = ${o.clientKey}`;
      return { ...(existing as unknown as OrderRef), created: false };
    }
    const ref = rows[0] as unknown as OrderRef;
    for (const p of o.photos) {
      await tx`insert into app.order_photos (order_id, mime, data) values (${ref.id}, ${p.mime}, ${p.data})`;
    }
    return { ...ref, created: true };
  }) as Promise<OrderRef & { created: boolean }>;
}
