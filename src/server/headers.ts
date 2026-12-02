import type { MiddlewareHandler } from 'hono';

/**
 * Content-Security-Policy for the app pages. Everything is served from our own origin: scripts, styles,
 * fonts, the manifest, the service worker and the API. Images may also be data: and blob: URLs (QR code,
 * photo previews before upload). The same string is in vercel.json and deploy/Caddyfile; a test checks.
 */
export const PAGE_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/** API answers are data, never documents. */
export const API_CSP = "default-src 'none'; frame-ancestors 'none'";

/** Uploaded images (logo, order photos): even if a browser opened one as a page, nothing in it could run. */
export const FILE_CSP = "default-src 'none'; frame-ancestors 'none'; sandbox";

/** Page headers for the Node server; answers that already set a policy (the API) keep their own. */
export function pageHeaders(): MiddlewareHandler {
  return async (c, next) => {
    await next();
    if (!c.res.headers.has('Content-Security-Policy')) c.header('Content-Security-Policy', PAGE_CSP);
    c.header('X-Frame-Options', 'DENY');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  };
}
