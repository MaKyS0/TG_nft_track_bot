import type { Sql } from './db';

/**
 * Showroom: a copy of the app for showing to prospective buyers. Anyone can open its demo cabinet without a
 * password, and every night at 04:00 Kazakhstan time its prices, company details, logo and orders go back
 * to the sample. Only on when the deployment says so (SHOWROOM=1): a company's own copy never wipes anything.
 */

/** The demo account. It has no password and signs in only through the demo entrance. */
export const DEMO_EMAIL = 'demo';
/** Not a hash of anything, so no password ever matches it. */
const NO_PASSWORD = '!demo: no password, signs in only through the demo entrance';

const KZ_OFFSET_MS = 5 * 3_600_000;
const RESET_HOUR = 4;
const DAY_MS = 86_400_000;
const MARK = 'showroom_reset_at';
const LOCK = 727_102;

/** The latest 04:00 Kazakhstan time (UTC+5) at or before `now`. */
export function lastResetPoint(now: Date): Date {
  const day = Math.floor((now.getTime() + KZ_OFFSET_MS - RESET_HOUR * 3_600_000) / DAY_MS);
  return new Date(day * DAY_MS + RESET_HOUR * 3_600_000 - KZ_OFFSET_MS);
}

/** Menu, dish photos, company details, logo and orders back to the sample. Accounts, sessions and notification settings stay. */
async function wipe(tx: Sql): Promise<void> {
  await tx`delete from app.orders`;
  await tx`delete from app.images`; // dish photos uploaded in the demo cabinet
  await tx`delete from app.assets`;
  await tx`delete from app.kv where key in ('catalog', 'company')`; // the sample comes back on the next read
  await tx`select setval('app.order_number_seq', 1001, false)`;
}

async function mark(tx: Sql, point: Date): Promise<void> {
  await tx`
    insert into app.kv (key, value, updated_at) values (${MARK}, to_jsonb(${point.toISOString()}::text), now())
    on conflict (key) do update set value = excluded.value, updated_at = now()`;
}

/**
 * Wipes once per reset point. The first call on a fresh copy only starts the clock, so turning the showroom on
 * does not wipe anything by itself. Safe to call from many instances at once.
 */
export async function resetIfDue(sql: Sql, now: Date): Promise<boolean> {
  const point = lastResetPoint(now);
  return (await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${LOCK})`;
    const [row] = await tx`select value #>> '{}' as at from app.kv where key = ${MARK}`;
    const last = row ? new Date(row.at as string) : null;
    if (last && last >= point) return false;
    if (last) await wipe(tx as unknown as Sql);
    await mark(tx as unknown as Sql, point);
    return last !== null;
  })) as boolean;
}

/** The "start the demo over" button. */
export async function resetNow(sql: Sql, now: Date): Promise<void> {
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${LOCK})`;
    await wipe(tx as unknown as Sql);
    await mark(tx as unknown as Sql, lastResetPoint(now));
  });
}

/** The demo account's id, creating it on first use. Any password set on it by hand is dropped again. */
export async function demoAdminId(sql: Sql): Promise<number> {
  const [row] = await sql`
    insert into app.admins (email, password_hash, is_demo) values (${DEMO_EMAIL}, ${NO_PASSWORD}, true)
    on conflict (email) do update set is_demo = true, password_hash = excluded.password_hash
    returning id`;
  return row.id as number;
}
