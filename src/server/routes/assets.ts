import { Hono } from 'hono';
import { l10n } from '../../shared/format';
import type { AppEnv } from '../app';
import type { Sql } from '../db';
import { FILE_CSP } from '../headers';
import { getCompany } from '../repo';

const ASSETS = new Set(['logo', 'icon-192', 'icon-512', 'icon-180']);
const PAPER = '#F6F5F2';

export function assetRoutes({ sql }: { sql: Sql }) {
  const r = new Hono<AppEnv>();

  r.get('/asset/:name', async (c) => {
    const name = c.req.param('name');
    if (!ASSETS.has(name)) return c.json({ error: 'not_found' }, 404);
    const [asset] = await sql`select mime, data from app.assets where name = ${name}`;
    if (!asset) return c.json({ error: 'not_found' }, 404);
    c.header('Content-Type', asset.mime as string);
    c.header('Content-Security-Policy', FILE_CSP);
    c.header('Cache-Control', c.req.query('v') ? 'public, max-age=31536000, immutable' : 'no-cache');
    return c.body(asset.data as Uint8Array<ArrayBuffer>);
  });

  // Dish photos. An id is never reused and a stored photo never changes, so browsers may keep it for a year.
  r.get('/img/:id{[0-9]{1,9}}', async (c) => {
    const [img] = await sql`select mime, data from app.images where id = ${Number(c.req.param('id'))}`;
    if (!img) return c.json({ error: 'not_found' }, 404);
    c.header('Content-Type', img.mime as string);
    c.header('Content-Security-Policy', FILE_CSP);
    c.header('Cache-Control', 'public, max-age=31536000, immutable');
    return c.body(img.data as Uint8Array<ArrayBuffer>);
  });

  /** The web app manifest, built from the company profile so each install carries its own name and icon. */
  r.get('/manifest.webmanifest', async (c) => {
    const company = await getCompany(sql);
    const admin = c.req.query('app') === 'admin';
    const v = company.logoVersion;
    const icons = admin
      ? [
          { src: '/icons/admin-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/admin-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        ]
      : v
        ? [
            { src: `/api/asset/icon-192?v=${v}`, sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: `/api/asset/icon-512?v=${v}`, sizes: '512x512', type: 'image/png', purpose: 'any' },
          ]
        : [
            { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ];
    const manifest = {
      id: admin ? '/admin/' : '/',
      name: admin ? `${company.name}: заказы` : company.name,
      short_name: admin ? 'Заказы' : company.name.slice(0, 24),
      description: admin ? 'Заказы, меню и доставка' : l10n(company.tagline, 'ru'),
      lang: 'ru',
      start_url: admin ? '/admin/' : '/',
      scope: admin ? '/admin/' : '/',
      display: 'standalone',
      orientation: 'portrait',
      background_color: PAPER,
      theme_color: admin ? '#1B1A17' : company.accent,
      icons,
    };
    c.header('Content-Type', 'application/manifest+json; charset=utf-8');
    c.header('Cache-Control', 'no-cache');
    return c.body(JSON.stringify(manifest));
  });

  return r;
}
