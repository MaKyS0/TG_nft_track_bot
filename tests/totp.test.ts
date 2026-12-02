import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, totp, verifyTotp } from '../src/server/totp';

const enc = (s: string) => new TextEncoder().encode(s);
// RFC 6238 appendix B uses this ASCII seed for SHA-1.
const SEED = enc('12345678901234567890');

describe('TOTP (RFC 6238)', () => {
  it('matches the RFC 6238 SHA-1 test vectors', async () => {
    const vectors: [number, string][] = [
      [59, '94287082'],
      [1111111109, '07081804'],
      [1111111111, '14050471'],
      [1234567890, '89005924'],
      [2000000000, '69279037'],
      [20000000000, '65353130'],
    ];
    for (const [t, code] of vectors) expect(await totp(SEED, t * 1000, 8)).toBe(code);
  });

  it('accepts the current and neighbouring 30-second steps only, and reports which step matched', async () => {
    const now = 1_800_000_000_000;
    const step = Math.floor(now / 30_000);
    expect(await verifyTotp(SEED, await totp(SEED, now), now)).toBe(step);
    expect(await verifyTotp(SEED, await totp(SEED, now - 30_000), now)).toBe(step - 1);
    expect(await verifyTotp(SEED, await totp(SEED, now + 30_000), now)).toBe(step + 1);
    expect(await verifyTotp(SEED, await totp(SEED, now - 90_000), now)).toBeNull();
    expect(await verifyTotp(SEED, 'abcdef', now)).toBeNull();
    expect(await verifyTotp(SEED, '', now)).toBeNull();
  });

  it('accepts the code typed with a space, as authenticator apps show it, but nothing longer or shorter', async () => {
    const now = 1_800_000_000_000;
    const code = await totp(SEED, now);
    expect(await verifyTotp(SEED, `${code.slice(0, 3)} ${code.slice(3)}`, now)).toBe(Math.floor(now / 30_000));
    expect(await verifyTotp(SEED, code.slice(0, 5), now)).toBeNull();
    expect(await verifyTotp(SEED, `${code}0`, now)).toBeNull();
  });
});

describe('base32 (RFC 4648)', () => {
  it('encodes the RFC 4648 vectors without padding and decodes them back', () => {
    const vectors: [string, string][] = [
      ['f', 'MY'],
      ['fo', 'MZXQ'],
      ['foo', 'MZXW6'],
      ['foob', 'MZXW6YQ'],
      ['fooba', 'MZXW6YTB'],
      ['foobar', 'MZXW6YTBOI'],
    ];
    for (const [plain, b32] of vectors) {
      expect(base32Encode(enc(plain))).toBe(b32);
      expect(new TextDecoder().decode(base32Decode(b32))).toBe(plain);
    }
    expect(new TextDecoder().decode(base32Decode('mzxw 6ytb oi'))).toBe('foobar');
  });
});
