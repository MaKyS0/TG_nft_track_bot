import type { Sql } from './db';

export interface Limits {
  /** Sign-in attempts from one address per 15 minutes. */
  loginPerIp: number;
  /** Wrong passwords or codes for one account per 15 minutes; after that the account waits out the window. */
  loginFailures: number;
  /** New orders from one address per 10 minutes. */
  ordersPerIp: number;
  /** New orders for one phone number per day. */
  ordersPerPhone: number;
  /** New orders from everyone together per hour: the ceiling for a flood from rotating addresses. */
  ordersPerHour: number;
  /** Showroom only: demo cabinet sign-ins from one address per hour, and from everyone together. */
  demoLoginsPerIp: number;
  demoLoginsPerHour: number;
}

export const DEFAULT_LIMITS: Limits = {
  loginPerIp: 10,
  loginFailures: 10,
  ordersPerIp: 10,
  ordersPerPhone: 5,
  ordersPerHour: 120,
  demoLoginsPerIp: 30,
  demoLoginsPerHour: 300,
};

/** Sign-in counters (per address and per account) use 15-minute windows. */
export const LOGIN_WINDOW_SECONDS = 900;

let calls = 0;

/**
 * Fixed-window counter shared by every server instance (it lives in Postgres, so it also works on
 * serverless). Counts this call; returns true while the key is still within the limit.
 */
export async function hit(sql: Sql, key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const [row] = await sql`
    insert into app.rate_limits (key, window_start, count) values (${key}, now(), 1)
    on conflict (key) do update set
      count = case when app.rate_limits.window_start < now() - make_interval(secs => ${windowSeconds}) then 1 else app.rate_limits.count + 1 end,
      window_start = case when app.rate_limits.window_start < now() - make_interval(secs => ${windowSeconds}) then now() else app.rate_limits.window_start end
    returning count`;
  // Windows are a day at most; now and then drop counters that have long expired.
  if (++calls % 200 === 0) await sql`delete from app.rate_limits where window_start < now() - interval '2 days'`;
  return (row.count as number) <= limit;
}

/** True when the key has already used up `limit` in its current window. Does not count this call. */
export async function reached(sql: Sql, key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const [row] = await sql`
    select count from app.rate_limits where key = ${key} and window_start >= now() - make_interval(secs => ${windowSeconds})`;
  return row !== undefined && (row.count as number) >= limit;
}

export async function clear(sql: Sql, key: string): Promise<void> {
  await sql`delete from app.rate_limits where key = ${key}`;
}

/**
 * Where the client address comes from:
 * - 'proxy': our own reverse proxy (Caddy on the client's server) puts it last in X-Forwarded-For;
 * - 'supabase': requests come through the Vercel rewrite, so X-Forwarded-For and CF-Connecting-IP hold
 *   Vercel's shared address and the customer's own is in X-Vercel-Forwarded-For. Someone calling the
 *   function directly can fake that header, which is why the per-account, per-phone and overall limits
 *   do not depend on addresses at all.
 */
export type IpSource = 'proxy' | 'supabase';

export function clientIp(source: IpSource, header: (name: string) => string | undefined): string {
  const first = (v: string | undefined) => v?.split(',')[0]?.trim();
  const last = (v: string | undefined) => v?.split(',').at(-1)?.trim();
  const ip =
    source === 'supabase'
      ? first(header('x-vercel-forwarded-for')) || header('cf-connecting-ip')?.trim() || first(header('x-forwarded-for'))
      : last(header('x-forwarded-for')) || header('x-real-ip')?.trim();
  return (ip || 'unknown').slice(0, 64);
}
