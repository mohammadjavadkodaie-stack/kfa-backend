import { sha256Hex } from '../auth/emergency/emergency-codes';
import {
  buildEmergencyCodes,
  EMERGENCY_CODE_A_ALPHABET,
  EMERGENCY_CODE_A_DOMAIN,
  randomString,
} from './gen-emergency-codes';

describe('buildEmergencyCodes', () => {
  it('builds code A as 40 email-local characters plus the fixed domain', () => {
    const { codeA } = buildEmergencyCodes();
    const local = codeA.slice(0, codeA.length - EMERGENCY_CODE_A_DOMAIN.length);

    expect(codeA.endsWith(EMERGENCY_CODE_A_DOMAIN)).toBe(true);
    expect(local).toHaveLength(40);
    expect(local).toMatch(/^[A-Za-z0-9._-]{40}$/);
  });

  it('builds code B as 48 characters including symbols', () => {
    const { codeB } = buildEmergencyCodes();

    expect(codeB).toHaveLength(48);
    expect(codeB).toMatch(/^[A-Za-z0-9!#$%^*-_=+]{48}$/);
  });

  it('prints the digest of the code it prints', () => {
    const { codeA, codeB, hashA, hashB } = buildEmergencyCodes();

    expect(hashA).toBe(sha256Hex(codeA));
    expect(hashB).toBe(sha256Hex(codeB));
    expect(hashA).toMatch(/^[0-9a-f]{64}$/);
    expect(hashB).toMatch(/^[0-9a-f]{64}$/);
  });

  it('draws a new pair every run', () => {
    expect(buildEmergencyCodes().codeB).not.toBe(buildEmergencyCodes().codeB);
  });
});

describe('randomString', () => {
  it('redraws a byte above the largest multiple of the alphabet instead of folding it', () => {
    // For 65 characters, 195 is already the first impossible byte; it must be discarded.
    const draws = [195, 0, 1];

    expect(randomString(EMERGENCY_CODE_A_ALPHABET, 2, () => draws.shift() ?? 0)).toBe('AB');
  });

  it('keeps the requested length from an injected source', () => {
    expect(randomString(EMERGENCY_CODE_A_ALPHABET, 12, () => 0)).toBe('A'.repeat(12));
  });
});
