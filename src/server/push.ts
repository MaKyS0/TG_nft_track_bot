import type { Sql } from './db';
import { redact } from './log';
import { getKv, setKv } from './repo';
import { encryptPayload, generateVapidKeys, type VapidKeys, vapidAuthorization } from './webpush';

/** The server's VAPID key pair, created on first use and kept in the database. */
export async function getVapid(sql: Sql): Promise<VapidKeys> {
  const stored = await getKv<VapidKeys>(sql, 'vapid');
  if (stored) return stored;
  const keys = await generateVapidKeys();
  await sql`insert into app.kv (key, value) values ('vapid', ${sql.json(keys as never)}) on conflict (key) do nothing`;
  return (await getKv<VapidKeys>(sql, 'vapid')) ?? keys;
}

export async function saveSiteUrl(sql: Sql, origin: string | undefined) {
  if (!origin || !/^https:\/\/[^/]+$/.test(origin)) return;
  const current = await getKv<{ url: string }>(sql, 'site');
  if (current?.url !== origin) await setKv(sql, 'site', { url: origin });
}

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
}

/** Sends the payload to every subscription; forgets subscriptions the push service reports as gone (404/410). */
export async function pushToAll(sql: Sql, fetchImpl: typeof fetch, payload: PushPayload): Promise<{ sent: number; removed: number }> {
  const subs = await sql`select endpoint, p256dh, auth from app.push_subscriptions`;
  if (subs.length === 0) return { sent: 0, removed: 0 };
  const vapid = await getVapid(sql);
  const site = await getKv<{ url: string }>(sql, 'site');
  const [admin] = await sql`select email from app.admins order by id limit 1`;
  const subject = site?.url ?? `mailto:${admin?.email ?? 'owner@example.com'}`;
  const bytes = new TextEncoder().encode(JSON.stringify(payload));

  let sent = 0;
  let removed = 0;
  await Promise.allSettled(
    subs.map(async (s) => {
      const endpoint = s.endpoint as string;
      const body = await encryptPayload({ p256dh: s.p256dh as string, auth: s.auth as string }, bytes);
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
          TTL: '86400',
          Urgency: 'high',
          Authorization: await vapidAuthorization(endpoint, vapid, subject),
        },
        body: body as Uint8Array<ArrayBuffer>,
      });
      if (res.status === 404 || res.status === 410) {
        await sql`delete from app.push_subscriptions where endpoint = ${endpoint}`;
        removed++;
      } else if (res.ok) {
        sent++;
      } else {
        console.error(`push failed: ${res.status} ${redact((await res.text().catch(() => '')).slice(0, 300))}`);
      }
    }),
  );
  return { sent, removed };
}
