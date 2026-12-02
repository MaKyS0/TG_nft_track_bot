import { b64url, concat, fromB64url } from './b64';

/**
 * Web Push with only WebCrypto, so the same code runs on Node and on Supabase Edge (Deno):
 * payload encryption per RFC 8291 (aes128gcm, RFC 8188) and VAPID per RFC 8292.
 */

export interface PushSubscriptionKeys {
  /** UA public key, uncompressed P-256 point, base64url */
  p256dh: string;
  /** 16-byte auth secret, base64url */
  auth: string;
}

export interface VapidKeys {
  /** uncompressed P-256 public key, base64url (the browser's applicationServerKey) */
  publicKey: string;
  privateJwk: JsonWebKey;
}

const RECORD_SIZE = 4096;
const enc = (s: string) => new TextEncoder().encode(s);
const buf = (b: Uint8Array) => b as Uint8Array<ArrayBuffer>;

async function hmac(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey('raw', buf(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, buf(data)));
}

export async function encryptPayload(
  sub: PushSubscriptionKeys,
  payload: Uint8Array,
  fixed: { salt?: Uint8Array; serverKeys?: { privateKey: CryptoKey; publicRaw: Uint8Array } } = {},
): Promise<Uint8Array> {
  const uaPublic = fromB64url(sub.p256dh);
  const authSecret = fromB64url(sub.auth);
  const salt = fixed.salt ?? crypto.getRandomValues(new Uint8Array(16));

  let serverKeys = fixed.serverKeys;
  if (!serverKeys) {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
    serverKeys = { privateKey: pair.privateKey, publicRaw: new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)) };
  }

  const uaKey = await crypto.subtle.importKey('raw', buf(uaPublic), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, serverKeys.privateKey, 256));

  // HKDF steps of RFC 8291 §3.4; every expand is a single block, so it is one HMAC with a 0x01 suffix.
  const prkKey = await hmac(authSecret, ecdhSecret);
  const keyInfo = concat(enc('WebPush: info\0'), uaPublic, serverKeys.publicRaw);
  const ikm = await hmac(prkKey, concat(keyInfo, new Uint8Array([1])));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concat(enc('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, concat(enc('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);

  const key = await crypto.subtle.importKey('raw', buf(cek), 'AES-GCM', false, ['encrypt']);
  const plaintext = concat(payload, new Uint8Array([2])); // 0x02: last (and only) record, no padding
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: buf(nonce) }, key, buf(plaintext)));

  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, RECORD_SIZE);
  return concat(salt, rs, new Uint8Array([serverKeys.publicRaw.length]), serverKeys.publicRaw, ciphertext);
}

export async function generateVapidKeys(): Promise<VapidKeys> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  return {
    publicKey: b64url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
    privateJwk: await crypto.subtle.exportKey('jwk', pair.privateKey),
  };
}

/** The Authorization header value for a push request (JWT valid for 12 hours). */
export async function vapidAuthorization(endpoint: string, keys: VapidKeys, subject: string, nowMs = Date.now()): Promise<string> {
  const header = b64url(enc(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64url(enc(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(nowMs / 1000) + 12 * 3600, sub: subject })));
  const key = await crypto.subtle.importKey('jwk', keys.privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  // WebCrypto returns r||s (IEEE P1363), which is exactly the JWS ES256 signature format.
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc(`${header}.${claims}`)));
  return `vapid t=${header}.${claims}.${b64url(signature)}, k=${keys.publicKey}`;
}
