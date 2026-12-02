/**
 * Node.js entry: the API under /api plus the built PWA from STATIC_DIR (default ./dist).
 * This is what runs on the client's server in Kazakhstan (see deploy/).
 */
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { createApp } from './app';
import { createAdmin } from './auth';
import { createSql, migrate } from './db';
import { pageHeaders } from './headers';

const env = process.env;
if (!env.DATABASE_URL) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}

const sql = createSql(env.DATABASE_URL, Number(env.DB_POOL ?? 10));
await migrate(sql);

// First start: create the owner from ADMIN_EMAIL / ADMIN_PASSWORD if there is no owner yet.
if (env.ADMIN_EMAIL && env.ADMIN_PASSWORD) {
  const [{ n }] = await sql`select count(*)::int as n from app.admins`;
  if (n === 0) {
    await createAdmin(sql, env.ADMIN_EMAIL, env.ADMIN_PASSWORD);
    console.log(`owner account created: ${env.ADMIN_EMAIL}`);
  }
}

const dist = env.STATIC_DIR ?? './dist';
const root = new Hono();

// CSP, no framing and friends on every page; API answers keep their own stricter policy.
root.use('*', pageHeaders());
// Caddy in front of us puts the client address last in X-Forwarded-For.
// SHOWROOM=1 only on a copy for showing to buyers: demo cabinet, data back to the sample every night.
const showroom = env.SHOWROOM === '1';
if (showroom) console.log('showroom: demo cabinet on, prices, company, logo and orders reset every night at 04:00 (UTC+5)');
root.route('/', createApp({ sql, ipSource: 'proxy', showroom }));

const noCache = (_path: string, c: { header: (k: string, v: string) => void }) => c.header('Cache-Control', 'no-cache');
root.use('/assets/*', serveStatic({ root: dist, onFound: (_p, c) => c.header('Cache-Control', 'public, max-age=31536000, immutable') }));
root.use('/sw.js', serveStatic({ root: dist, onFound: noCache }));
root.get('/admin', (c) => c.redirect('/admin/', 301));
root.use('*', serveStatic({ root: dist, onFound: (path, c) => (path.endsWith('.html') ? noCache(path, c) : undefined) }));
// Anything else is the customer app (both apps route inside the page).
root.get('/admin/*', serveStatic({ path: `${dist}/admin/index.html`, onFound: noCache }));
root.get('*', serveStatic({ path: `${dist}/index.html`, onFound: noCache }));

const port = Number(env.PORT ?? 8787);
const server = serve({ fetch: root.fetch, port, hostname: env.HOST ?? '0.0.0.0' }, () => console.log(`listening on :${port}`));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close();
    void sql.end({ timeout: 5 }).finally(() => process.exit(0));
  });
}
