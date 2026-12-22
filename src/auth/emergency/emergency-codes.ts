import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Emergency owner codes (Stage 12.4a).
 *
 * The owner carries two long random codes; one is typed into the email field of
 * the ordinary sign-in form and the other into the password field. Only their
 * SHA-256 digests are configured, so a copy of the environment file holds no
 * value that can be typed back into the API.
 */

/** One SHA-256 digest, in bytes. */
const DIGEST_BYTES = 32;

/**
 * Compared against when a hash is missing or malformed. A digest of a typed
 * code is never all zeroes, so this can only ever fail - and both comparisons
 * still run, which is what keeps the timing flat.
 */
const NO_HASH = Buffer.alloc(DIGEST_BYTES);

/** SHA-256 of one code as lowercase hex: the exact value EMERGENCY_CODE_*_SHA256 takes. */
export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function decodeHash(value: string | undefined): Buffer {
  if (value === undefined) return NO_HASH;

  const decoded = Buffer.from(value, 'hex');

  return decoded.length === DIGEST_BYTES ? decoded : NO_HASH;
}

/**
 * Compares both typed codes against their configured hashes.
 *
 * The fields are compared exactly as typed: nothing is trimmed, lowercased or
 * normalised, because the code is a secret and not an address. Both comparisons
 * always run on equally long digests, so neither the timing of a refusal nor its
 * shape reveals which of the two codes was wrong, or whether the feature is
 * configured at all.
 */
export function verifyCodes(
  emailField: string,
  passwordField: string,
  hashA: string | undefined,
  hashB: string | undefined,
): boolean {
  const typedA = Buffer.from(sha256Hex(emailField), 'hex');
  const typedB = Buffer.from(sha256Hex(passwordField), 'hex');
  const matchA = timingSafeEqual(typedA, decodeHash(hashA));
  const matchB = timingSafeEqual(typedB, decodeHash(hashB));

  return matchA && matchB;
}
