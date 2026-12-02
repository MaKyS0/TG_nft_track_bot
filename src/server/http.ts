import type { Context } from 'hono';

/** The JSON body, or undefined when the request is not JSON. */
export async function readJson(c: Context): Promise<unknown> {
  if (!c.req.header('content-type')?.includes('application/json')) return undefined;
  try {
    return await c.req.json();
  } catch {
    return undefined;
  }
}

export function bytesFromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const IMAGE_RE = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

function looksLike(mime: string, b: Uint8Array): boolean {
  if (mime === 'image/jpeg') return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (mime === 'image/png') return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  return String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP';
}

/** A JPEG/PNG/WebP data URL → bytes; 'too_large' above maxBytes; null if it is not such an image. */
export function decodeImage(dataUrl: string, maxBytes: number): { mime: string; data: Uint8Array } | 'too_large' | null {
  const m = IMAGE_RE.exec(dataUrl);
  if (!m) return null;
  const b64 = m[2];
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  if (Math.floor((b64.length * 3) / 4) - padding > maxBytes) return 'too_large';
  try {
    const data = bytesFromBase64(b64);
    return looksLike(m[1], data) ? { mime: m[1], data } : null;
  } catch {
    return null;
  }
}

/** Is s a real calendar date in YYYY-MM-DD form (rejects 2026-02-30)? */
export function isRealDate(s: string): boolean {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
