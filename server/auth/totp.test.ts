import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  newRecoveryCodes,
  newTotpSecret,
  normalizeRecoveryCode,
  otpauthUri,
  stepAt,
  totpCode,
  verifyTotp,
} from './totp.ts';

// RFC 6238 appendix B, SHA-1 key "12345678901234567890": the last 6 of its 8 digit codes
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));
const RFC_VECTORS: [number, string][] = [
  [59, '287082'],
  [1111111109, '081804'],
  [1111111111, '050471'],
  [1234567890, '005924'],
  [2000000000, '279037'],
];

describe('totp', () => {
  it('matches the RFC 6238 test vectors', () => {
    for (const [seconds, code] of RFC_VECTORS) expect(totpCode(RFC_SECRET, stepAt(seconds * 1000))).toBe(code);
  });

  it('round-trips base32', () => {
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32Decode('MZXW6YTBOI').toString()).toBe('foobar');
    expect(base32Decode(newTotpSecret())).toHaveLength(20);
    expect(() => base32Decode('not base32!')).toThrow();
  });

  it('accepts one step of drift, each code only once', () => {
    const now = 1_800_000_000_000;
    const step = stepAt(now);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step), null, now)).toBe(step);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 1), null, now)).toBe(step - 1);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step + 1), null, now)).toBe(step + 1);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 2), null, now)).toBeNull();
    // Replayed: the step was already used
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step), step, now)).toBeNull();
    // Spaces as some apps show them, garbage refused
    const spaced = totpCode(RFC_SECRET, step).replace(/^(\d{3})/, '$1 ');
    expect(verifyTotp(RFC_SECRET, spaced, null, now)).toBe(step);
    expect(verifyTotp(RFC_SECRET, 'abcdef', null, now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, '1234567', null, now)).toBeNull();
  });

  it('builds the otpauth link and recovery codes', () => {
    expect(otpauthUri('alice', 'ABC')).toBe(
      'otpauth://totp/BanviewR%3Aalice?secret=ABC&issuer=BanviewR&algorithm=SHA1&digits=6&period=30',
    );
    const codes = newRecoveryCodes();
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) expect(code).toMatch(/^[a-z2-7]{4}-[a-z2-7]{4}-[a-z2-7]{2}$/);
    expect(normalizeRecoveryCode(' K7M2-x9qd 4F ')).toBe('k7m2x9qd4f');
  });
});
