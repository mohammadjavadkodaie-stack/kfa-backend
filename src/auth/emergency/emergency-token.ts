import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

/**
 * HS256 emergency tokens (Stage 12.4a), built by hand on `node:crypto` in the
 * same shape as the access tokens.
 *
 * Two things keep the families apart. The header algorithm is fixed data that
 * is compared rather than obeyed, and the payload carries a `typ` claim no
 * session token has plus its own signing secret. So an emergency token can
 * never verify in `access-token.ts` and an access token can never verify here,
 * and nothing in this file creates a user, session or device row.
 */

/** Fixed algorithm; the header `alg` is compared, never used to pick one. */
export const EMERGENCY_TOKEN_ALGORITHM = 'HS256';

/** Payload marker: a token without it is a different kind of token entirely. */
export const EMERGENCY_TOKEN_TYP = 'emergency';

/**
 * How long a break-glass token stays usable. Long enough to act on, short on
 * purpose: it is issued without a session, so nothing can revoke it.
 */
export const EMERGENCY_TOKEN_TTL_SECONDS = 900;

/** Defensive bound: a real token is ~300 characters. */
const MAX_TOKEN_LENGTH = 4096;
const SIGNATURE_LENGTH = 32;
const SEGMENT_PATTERN = /^[A-Za-z0-9_-]+$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface EmergencyTokenClaims {
  readonly typ: string;
  /** Random id, so two tokens issued in the same second are not identical. */
  readonly jti: string;
  readonly iat: number;
  readonly exp: number;
}

export interface SignEmergencyTokenInput {
  readonly secret: string;
  readonly issuedAtSeconds: number;
  readonly ttlSeconds: number;
}

export interface VerifyEmergencyTokenInput {
  readonly secret: string;
  readonly token: unknown;
  /** Injectable clock; seconds since the epoch. */
  readonly nowSeconds: number;
}

function encodeSegment(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

function sign(secret: string, signingInput: string): Buffer {
  return createHmac('sha256', secret).update(signingInput, 'utf8').digest();
}

function decodeSegment(segment: string): Record<string, unknown> | null {
  try {
    const decoded: unknown = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));

    return typeof decoded === 'object' && decoded !== null
      ? (decoded as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function isClaims(
  value: Record<string, unknown>,
): value is Record<string, unknown> & EmergencyTokenClaims {
  return (
    value.typ === EMERGENCY_TOKEN_TYP &&
    typeof value.jti === 'string' &&
    UUID_PATTERN.test(value.jti) &&
    typeof value.iat === 'number' &&
    Number.isInteger(value.iat) &&
    typeof value.exp === 'number' &&
    Number.isInteger(value.exp)
  );
}

export function signEmergencyToken(input: SignEmergencyTokenInput): string {
  const header = encodeSegment({ alg: EMERGENCY_TOKEN_ALGORITHM, typ: 'JWT' });
  const claims: EmergencyTokenClaims = {
    typ: EMERGENCY_TOKEN_TYP,
    jti: randomUUID(),
    iat: input.issuedAtSeconds,
    exp: input.issuedAtSeconds + input.ttlSeconds,
  };
  const signingInput = `${header}.${encodeSegment(claims)}`;

  return `${signingInput}.${sign(input.secret, signingInput).toString('base64url')}`;
}

/** Returns the claims of a valid, unexpired token, or null. Never throws. */
export function verifyEmergencyToken(
  input: VerifyEmergencyTokenInput,
): EmergencyTokenClaims | null {
  const { token, secret } = input;

  if (typeof token !== 'string' || token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
    return null;
  }

  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [headerSegment, payloadSegment, signatureSegment] = parts as [string, string, string];

  if (
    !SEGMENT_PATTERN.test(headerSegment) ||
    !SEGMENT_PATTERN.test(payloadSegment) ||
    !SEGMENT_PATTERN.test(signatureSegment)
  ) {
    return null;
  }

  const signature = Buffer.from(signatureSegment, 'base64url');
  const expected = sign(secret, `${headerSegment}.${payloadSegment}`);

  // Length first: timingSafeEqual throws on a mismatch instead of returning false.
  if (signature.length !== SIGNATURE_LENGTH || !timingSafeEqual(signature, expected)) {
    return null;
  }

  const header = decodeSegment(headerSegment);
  if (header === null || header.alg !== EMERGENCY_TOKEN_ALGORITHM) return null;

  const claims = decodeSegment(payloadSegment);
  if (claims === null || !isClaims(claims)) return null;

  if (claims.exp <= input.nowSeconds) return null;

  return claims;
}
