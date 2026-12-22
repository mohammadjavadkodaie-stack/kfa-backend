import { sha256Hex, verifyCodes } from './emergency-codes';

const CODE_A = 'aB3._xQ9-abcdefghijklmnopqrstuvwxyz0123456789@emergency.invalid';
const CODE_B = 'B9!code-b-#$%^-*_=+0123456789abcdefghijklmnopqrstuvwx';
const HASH_A = sha256Hex(CODE_A);
const HASH_B = sha256Hex(CODE_B);

/** Digest of "abc": a fixed value, so a self-consistent but wrong hash cannot pass. */
const KNOWN_SHA256_OF_ABC = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

describe('sha256Hex', () => {
  it('matches the known digest of a fixed string', () => {
    expect(sha256Hex('abc')).toBe(KNOWN_SHA256_OF_ABC);
  });

  it('is 64 lowercase hex characters', () => {
    expect(sha256Hex(CODE_A)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('verifyCodes', () => {
  it('accepts both codes exactly as typed', () => {
    expect(verifyCodes(CODE_A, CODE_B, HASH_A, HASH_B)).toBe(true);
  });

  it('rejects a wrong code A', () => {
    expect(verifyCodes(`${CODE_A}x`, CODE_B, HASH_A, HASH_B)).toBe(false);
  });

  it('rejects a wrong code B', () => {
    expect(verifyCodes(CODE_A, `${CODE_B}x`, HASH_A, HASH_B)).toBe(false);
  });

  it('rejects two wrong codes', () => {
    expect(verifyCodes('a', 'b', HASH_A, HASH_B)).toBe(false);
  });

  it('rejects fields of another length without throwing', () => {
    expect(verifyCodes('', '', HASH_A, HASH_B)).toBe(false);
    expect(verifyCodes(CODE_A.repeat(3), CODE_B.repeat(3), HASH_A, HASH_B)).toBe(false);
  });

  it('compares raw strings: a padded or recased field never matches', () => {
    expect(verifyCodes(` ${CODE_A} `, CODE_B, HASH_A, HASH_B)).toBe(false);
    expect(verifyCodes(CODE_A.toUpperCase(), CODE_B, HASH_A, HASH_B)).toBe(false);
  });

  it('refuses when the feature is off (no configured hashes)', () => {
    expect(verifyCodes(CODE_A, CODE_B, undefined, undefined)).toBe(false);
  });

  it('refuses a half-configured or malformed hash', () => {
    expect(verifyCodes(CODE_A, CODE_B, HASH_A, undefined)).toBe(false);
    expect(verifyCodes(CODE_A, CODE_B, undefined, HASH_B)).toBe(false);
    expect(verifyCodes(CODE_A, CODE_B, HASH_A, 'not-a-digest')).toBe(false);
  });
});
