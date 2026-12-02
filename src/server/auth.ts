import { argon2id } from 'hash-wasm';
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AppEnv } from './app';
import { b64url, fromB64url, sha256Hex } from './b64';
import type { Sql } from './db';

const SESSION_DAYS = 30;
const COOKIE = 'sid';
const COOKIE_PATH = '/api';

/** Argon2id at the OWASP minimum: 19 MiB of memory, 2 passes, 1 lane. */
const ARGON2 = { memorySize: 19_456, iterations: 2, parallelism: 1, hashLength: 32 } as const;
const CURRENT = `$argon2id$v=19$m=${ARGON2.memorySize},t=${ARGON2.iterations},p=${ARGON2.parallelism}$`;
const ARGON2_RE = /^\$argon2id\$v=19\$m=(\d{1,7}),t=(\d{1,2}),p=(\d{1,2})\$([A-Za-z0-9+/]{11,64})\$([A-Za-z0-9+/]{22,86})$/;

/** A PHC string: "$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>". */
export async function hashPassword(password: string): Promise<string> {
  return argon2id({ password, salt: crypto.getRandomValues(new Uint8Array(16)), ...ARGON2, outputType: 'encoded' });
}

/** Stored hashes made with other settings (or the old PBKDF2 scheme) are replaced at the next sign-in. */
export const needsRehash = (stored: string) => !stored.startsWith(CURRENT);

const fromB64 = (s: string) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function verifyArgon2(password: string, stored: string): Promise<boolean> {
  const m = ARGON2_RE.exec(stored);
  if (!m) return false;
  const [memorySize, iterations, parallelism] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // Bounds keep a damaged or planted value from tying up the server.
  if (memorySize < 1024 || memorySize > 262_144 || iterations < 1 || iterations > 10 || parallelism < 1 || parallelism > 4) return false;
  const expected = fromB64(m[5]);
  const actual = await argon2id({ password, salt: fromB64(m[4]), memorySize, iterations, parallelism, hashLength: expected.length, outputType: 'binary' });
  return sameBytes(actual, expected);
}

/** The scheme used before Argon2id: "pbkdf2$<iterations>$<salt>$<hash>", base64url parts. */
async function verifyPbkdf2(password: string, stored: string): Promise<boolean> {
  const [, iter, saltPart, hashPart] = stored.split('$');
  const iterations = Number(iter);
  if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 2_000_000 || !saltPart || !hashPart) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromB64url(saltPart) as BufferSource, iterations }, key, 256);
  return sameBytes(new Uint8Array(bits), fromB64url(hashPart));
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  try {
    if (stored.startsWith('$argon2id$')) return await verifyArgon2(password, stored);
    if (stored.startsWith('pbkdf2$')) return await verifyPbkdf2(password, stored);
  } catch {
    // malformed stored value
  }
  return false;
}

let throwaway: Promise<string> | null = null;

/** Spends the same time as a real check, so an unknown email cannot be told apart by how fast it fails. */
export async function verifyAgainstNothing(password: string): Promise<false> {
  throwaway ??= hashPassword(b64url(crypto.getRandomValues(new Uint8Array(16))));
  await verifyPassword(password, await throwaway);
  return false;
}

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

/** Creates the owner account, or resets its password if the email exists. */
export async function createAdmin(sql: Sql, email: string, password: string): Promise<number> {
  const hash = await hashPassword(password);
  const [row] = await sql`
    insert into app.admins (email, password_hash) values (${normalizeEmail(email)}, ${hash})
    on conflict (email) do update set password_hash = excluded.password_hash
    returning id`;
  return row.id as number;
}

function isHttps(c: Context): boolean {
  const proto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim();
  return (proto ?? new URL(c.req.url).protocol.replace(':', '')) === 'https';
}

export async function startSession(c: Context, sql: Sql, adminId: number, days = SESSION_DAYS): Promise<void> {
  const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
  await sql`delete from app.sessions where expires_at < now()`;
  await sql`
    insert into app.sessions (token_hash, admin_id, expires_at)
    values (${await sha256Hex(token)}, ${adminId}, now() + make_interval(days => ${days}))`;
  // Strict: the cookie only ever rides on the cabinet's own fetch() calls, never on a link from elsewhere.
  setCookie(c, COOKIE, token, { path: COOKIE_PATH, httpOnly: true, sameSite: 'Strict', secure: isHttps(c), maxAge: days * 86400 });
}

export async function endSession(c: Context, sql: Sql): Promise<void> {
  const token = getCookie(c, COOKIE);
  if (token) await sql`delete from app.sessions where token_hash = ${await sha256Hex(token)}`;
  deleteCookie(c, COOKIE, { path: COOKIE_PATH, secure: isHttps(c) });
}

/** Turns off two-step sign-in and ends every session of that account (the lost phone may still be signed in). */
export async function resetTwoFactor(sql: Sql, email: string): Promise<boolean> {
  const rows = await sql`
    update app.admins set totp_secret = null, totp_pending = null, totp_last_step = null
    where email = ${normalizeEmail(email)} returning id`;
  if (rows.length === 0) return false;
  await sql`delete from app.sessions where admin_id = ${rows[0].id as number}`;
  return true;
}

/** Ends every session of this owner except the one with `keepHash`; returns how many were ended. */
export async function revokeOtherSessions(sql: Sql, adminId: number, keepHash: string): Promise<number> {
  const rows = await sql`delete from app.sessions where admin_id = ${adminId} and token_hash <> ${keepHash} returning 1`;
  return rows.length;
}

/** 401 unless the request carries a live session; sets c.var.adminId, c.var.sessionHash and c.var.demo. */
export function requireAdmin(sql: Sql): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const token = getCookie(c, COOKIE);
    if (!token || token.length > 100) return c.json({ error: 'unauthorized' }, 401);
    const hash = await sha256Hex(token);
    const rows = await sql`
      select s.admin_id, a.is_demo from app.sessions s join app.admins a on a.id = s.admin_id
      where s.token_hash = ${hash} and s.expires_at > now()`;
    if (rows.length === 0) return c.json({ error: 'unauthorized' }, 401);
    c.set('adminId', rows[0].admin_id as number);
    c.set('sessionHash', hash);
    c.set('demo', rows[0].is_demo === true);
    c.header('Cache-Control', 'no-store');
    await next();
  };
}
