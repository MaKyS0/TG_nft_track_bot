import { describe, expect, it } from 'vitest';
import { hashPassword, needsRehash, verifyPassword } from '../src/server/auth';

// Made with the previous PBKDF2 scheme for the password 'legacy pass 1'.
const LEGACY = 'pbkdf2$210000$wdP00sfEv9HLNdP3mAhtsA$itTh1Gp1paHObfz9aahhBK8S7t-q-0XZ2A7wnMj8H40'; // gitleaks:allow

describe('passwords', () => {
  it('hashes new passwords with Argon2id at the OWASP minimum (19 MiB, t=2, p=1)', async () => {
    const stored = await hashPassword('correct horse 1');
    expect(stored).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/);
    expect(await verifyPassword('correct horse 1', stored)).toBe(true);
    expect(await verifyPassword('correct horse 2', stored)).toBe(false);
    expect(needsRehash(stored)).toBe(false);
  });

  it('salts every hash', async () => {
    expect(await hashPassword('same')).not.toBe(await hashPassword('same'));
  });

  it('still accepts passwords stored with the old PBKDF2 scheme and marks them for rehashing', async () => {
    expect(await verifyPassword('legacy pass 1', LEGACY)).toBe(true);
    expect(await verifyPassword('legacy pass 2', LEGACY)).toBe(false);
    expect(needsRehash(LEGACY)).toBe(true);
  });

  it('treats malformed stored values as a mismatch instead of throwing', async () => {
    for (const stored of ['', 'plain', 'pbkdf2$abc$x$y', 'bcrypt$10$aaa$bbb', 'pbkdf2$99999999$AAAA$AAAA', '$argon2id$v=19$m=19456,t=2,p=1$bad$bad']) {
      expect(await verifyPassword('x', stored)).toBe(false);
    }
  });
});
