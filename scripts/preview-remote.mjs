// Serves the built PWA (dist/) on localhost and forwards /api to a deployed API, the same way the
// Vercel rewrite does. Useful to try the real interface against the Supabase test backend:
//   API_ORIGIN=https://<project-ref>.supabase.co/functions/v1 PORT=8790 node scripts/preview-remote.mjs
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { readFileSync } from 'node:fs';
import { Hono } from 'hono';

const target = process.env.API_ORIGIN;
if (!target) {
  console.error('Set API_ORIGIN, e.g. https://<ref>.supabase.co/functions/v1');
  process.exit(1);
}
const port = Number(process.env.PORT ?? 8790);
const app = new Hono();

app.all('/api/*', async (c) => {
  const url = new URL(c.req.url);
  const headers = new Headers(c.req.raw.headers);
  headers.delete('host');
  headers.set('x-forwarded-proto', 'https');
  const res = await fetch(`${target}${url.pathname}${url.search}`, {
    method: c.req.method,
    headers,
    body: ['GET', 'HEAD'].includes(c.req.method) ? undefined : await c.req.arrayBuffer(),
    redirect: 'manual',
  });
  const out = new Headers(res.headers);
  for (const h of ['content-encoding', 'content-length', 'transfer-encoding']) out.delete(h);
  return new Response(res.body, { status: res.status, headers: out });
});

// The page headers Vercel adds (CSP, frame and HSTS rules), straight from vercel.json.
const vercelHeaders = JSON.parse(readFileSync('vercel.json', 'utf8')).headers.filter((h) => h.source === '/(.*)' || h.source === '/((?!api/).*)');
app.use('*', async (c, next) => {
  await next();
  if (c.req.path.startsWith('/api/')) return;
  for (const rule of vercelHeaders) for (const { key, value } of rule.headers) c.res.headers.set(key, value);
});

app.get('/admin', (c) => c.redirect('/admin/'));
app.use('*', serveStatic({ root: './dist' }));
app.get('/admin/*', serveStatic({ path: './dist/admin/index.html' }));
app.get('*', serveStatic({ path: './dist/index.html' }));

serve({ fetch: app.fetch, port }, () => console.log(`http://localhost:${port} -> ${target}`));
