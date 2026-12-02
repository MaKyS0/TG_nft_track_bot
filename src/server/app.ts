import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { csrf } from 'hono/csrf';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import ru from 'zod/v4/locales/ru.js';
import { migrate, type Sql } from './db';
import { API_CSP } from './headers';
import { logError } from './log';
import { notifyNewOrder } from './notify';
import { DEFAULT_LIMITS, type IpSource, type Limits } from './ratelimit';
import { adminRoutes } from './routes/admin';
import { assetRoutes } from './routes/assets';
import { publicRoutes } from './routes/public';
import { lastResetPoint, resetIfDue } from './showroom';

export interface Deps {
  sql: Sql;
  /** Work to finish after the response (notifications). Edge runtimes pass waitUntil here. */
  defer?: (p: Promise<unknown>) => void;
  fetch?: typeof fetch;
  now?: () => Date;
  /** Called with the id of every newly created order (after the response is built). */
  onOrderCreated?: (orderId: number) => void;
  /** Where the client address comes from (see clientIp). Default: our own reverse proxy. */
  ipSource?: IpSource;
  /** Overrides for request limits (tests use small ones). */
  limits?: Partial<Limits>;
  /** A showroom for prospective buyers: demo cabinet without a password, data back to the sample every night. */
  showroom?: boolean;
}

export type AppEnv = { Variables: { adminId: number; sessionHash: string; demo: boolean } };

// Validation messages the owner may see in the price editor are in Russian.
z.config(ru());

const SAFE_METHOD = /^(GET|HEAD|OPTIONS)$/;
const JSON_TYPE = /^application\/json\s*(;|$)/i;

/** Largest body each endpoint reads; everything else gets 32 KB. */
const BODY_LIMITS: Record<string, number> = {
  '/api/admin/images': 1024 * 1024, // one dish photo, resized in the browser
  '/api/admin/logo': 2 * 1024 * 1024,
  '/api/admin/catalog': 512 * 1024,
  '/api/admin/company': 64 * 1024,
};
const DEFAULT_BODY_LIMIT = 32 * 1024;

export function createApp(deps: Deps) {
  const sql = deps.sql;
  const now = deps.now ?? (() => new Date());
  const fetchImpl = deps.fetch ?? ((input, init) => fetch(input, init));
  const defer =
    deps.defer ??
    ((p: Promise<unknown>) => {
      p.catch((e) => logError('background task failed', e));
    });
  const onOrderCreated = deps.onOrderCreated ?? ((id: number) => defer(notifyNewOrder({ sql, fetch: fetchImpl }, id)));
  const limits: Limits = { ...DEFAULT_LIMITS, ...deps.limits };
  const ipSource = deps.ipSource ?? 'proxy';
  const showroom = deps.showroom ?? false;

  let ready: Promise<void> | null = null;
  const app = new Hono<AppEnv>().basePath('/api');

  // On every answer, errors included.
  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    if (!c.res.headers.has('Content-Security-Policy')) c.header('Content-Security-Policy', API_CSP);
  });

  // CSRF, two fences. The framework's own check refuses form-style posts from other sites. And every change
  // must be JSON from our own pages: another site can neither send JSON without the browser asking us first
  // (CORS, which we never allow) nor claim Sec-Fetch-Site: same-origin.
  app.use('*', csrf());
  app.use('*', async (c, next) => {
    if (SAFE_METHOD.test(c.req.method)) return next();
    const site = c.req.header('sec-fetch-site');
    if (site !== undefined && site !== 'same-origin') return c.json({ error: 'forbidden' }, 403);
    if (!JSON_TYPE.test(c.req.header('content-type') ?? '')) return c.json({ error: 'unsupported_media_type' }, 415);
    return next();
  });

  const tooLarge = { onError: (c: Parameters<MiddlewareHandler>[0]) => c.json({ error: 'too_large' }, 413) };
  const bodyLimits = new Map(Object.entries(BODY_LIMITS).map(([path, maxSize]) => [path, bodyLimit({ maxSize, ...tooLarge })]));
  const defaultBodyLimit = bodyLimit({ maxSize: DEFAULT_BODY_LIMIT, ...tooLarge });
  app.use('*', (c, next) => (bodyLimits.get(c.req.path) ?? defaultBodyLimit)(c, next));

  app.use('*', async (_c, next) => {
    ready ??= migrate(sql).catch((e) => {
      ready = null;
      throw e;
    });
    await ready;
    await next();
  });

  if (showroom) {
    // The nightly reset runs on the first request after 04:00 (no scheduler needed on serverless).
    let nextCheck = 0;
    app.use('*', async (_c, next) => {
      const t = now();
      if (t.getTime() >= nextCheck) {
        await resetIfDue(sql, t);
        nextCheck = lastResetPoint(t).getTime() + 86_400_000;
      }
      await next();
    });
  }

  app.onError((err, c) => {
    if (err instanceof HTTPException) {
      return c.json({ error: err.status === 403 ? 'forbidden' : err.status === 413 ? 'too_large' : 'bad_request' }, err.status);
    }
    // The answer says nothing about the cause; the log has it, with secrets masked.
    logError(`${c.req.method} ${c.req.path}`, err);
    return c.json({ error: 'server' }, 500);
  });
  app.notFound((c) => c.json({ error: 'not_found' }, 404));

  app.route('/', publicRoutes({ sql, now, onOrderCreated, limits, ipSource }));
  app.route('/', assetRoutes({ sql }));
  app.route('/admin', adminRoutes({ sql, now, fetch: fetchImpl, limits, ipSource, showroom }));
  return app;
}
