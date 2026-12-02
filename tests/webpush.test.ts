import { describe, expect, it } from 'vitest';
import { b64url, fromB64url } from '../src/server/b64';
import { encryptPayload, generateVapidKeys, vapidAuthorization } from '../src/server/webpush';

// RFC 8291, Appendix A: every value below is copied from the RFC.
const RFC = {
  plaintext: 'V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg', // gitleaks:allow (RFC 8291 test vector)
  body:
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};

async function rfcServerKeys() {
  const pub = fromB64url(RFC.asPublic);
  const privateKey = await crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', d: RFC.asPrivate, x: b64url(pub.slice(1, 33)), y: b64url(pub.slice(33, 65)), ext: true },
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits'],
  );
  return { privateKey, publicRaw: pub };
}

describe('encryptPayload (RFC 8291 aes128gcm)', () => {
  it('reproduces the RFC 8291 example byte for byte', async () => {
    const body = await encryptPayload(
      { p256dh: RFC.uaPublic, auth: RFC.auth },
      fromB64url(RFC.plaintext),
      { salt: fromB64url(RFC.salt), serverKeys: await rfcServerKeys() },
    );
    expect(b64url(body)).toBe(RFC.body);
  });

  it('uses a fresh salt and key for every message', async () => {
    const payload = new TextEncoder().encode('hi');
    const a = await encryptPayload({ p256dh: RFC.uaPublic, auth: RFC.auth }, payload);
    const b = await encryptPayload({ p256dh: RFC.uaPublic, auth: RFC.auth }, payload);
    expect(b64url(a.slice(0, 16))).not.toBe(b64url(b.slice(0, 16)));
    expect(b64url(a.slice(21, 86))).not.toBe(b64url(b.slice(21, 86)));
    // record size 4096 and a 65-byte key id
    expect([...a.slice(16, 21)]).toEqual([0, 0, 16, 0, 65]);
  });
});

describe('vapidAuthorization (RFC 8292)', () => {
  it('signs a JWT for the push service origin that the public key verifies', async () => {
    const keys = await generateVapidKeys();
    const now = Date.UTC(2026, 10, 27, 12, 0, 0);
    const header = await vapidAuthorization('https://fcm.googleapis.com/fcm/send/abc:def', keys, 'mailto:owner@example.kz', now);
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header);
    expect(m).not.toBeNull();
    const [, h, c, s, k] = m as RegExpExecArray;
    expect(k).toBe(keys.publicKey);
    expect(JSON.parse(new TextDecoder().decode(fromB64url(h)))).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(JSON.parse(new TextDecoder().decode(fromB64url(c)))).toEqual({
      aud: 'https://fcm.googleapis.com',
      exp: now / 1000 + 12 * 3600,
      sub: 'mailto:owner@example.kz',
    });
    const pub = await crypto.subtle.importKey('raw', fromB64url(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, fromB64url(s), new TextEncoder().encode(`${h}.${c}`));
    expect(ok).toBe(true);
  });
});
