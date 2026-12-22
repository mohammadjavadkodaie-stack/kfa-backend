import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * The signed, short-lived link that is the only way to read an attachment.
 *
 * The token carries identifiers and an expiry and nothing else: no object key,
 * no content type, no file name, no bytes. It is bound to one attachment and one
 * viewer, so a link minted for one conversation cannot be re-pointed at another,
 * and it is signed over a scope claim that no other token in the API uses - a
 * document view link can therefore never be redeemed here, or the other way
 * round.
 *
 * Unlike the identity-document link this one is not single-use: it backs a plain
 * download, which a browser may retry or a user may click twice. Its life is
 * what limits it - two minutes, and `no-store` on the answer.
 */

/** How long a download link stays usable. */
export const SUPPORT_DOWNLOAD_TTL_SECONDS = 120;

/** Defensive bound: a valid token is a few hundred characters. */
export const SUPPORT_DOWNLOAD_TOKEN_MAX_LENGTH = 2048;

const TOKEN_VERSION = 1;
/** The claim every token of this family carries and no other family does. */
const TOKEN_SCOPE = 'support_attachment';
const SIGNATURE_BYTES = 32;
/** 16 random bytes, base64url. */
const NONCE_BYTES = 16;
const NONCE_PATTERN = /^[A-Za-z0-9_-]{22}$/u;
const SEGMENT_PATTERN = /^[A-Za-z0-9_-]+$/u;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export interface SupportDownloadClaims {
  /** One per minted link; makes two links for one file distinguishable. */
  readonly nonce: string;
  readonly attachmentId: string;
  readonly viewerUserId: string;
  /** Seconds since the epoch. */
  readonly exp: number;
}

export interface IssueSupportDownloadInput {
  readonly secret: string;
  readonly attachmentId: string;
  readonly viewerUserId: string;
  /** Injectable so the specs own the clock. */
  readonly nowMs: number;
}

export interface IssuedSupportDownload {
  readonly token: string;
  readonly expiresInSeconds: number;
}

function sign(secret: string, payloadSegment: string): Buffer {
  return createHmac('sha256', secret).update(payloadSegment, 'utf8').digest();
}

function isClaims(
  value: unknown,
): value is SupportDownloadClaims & { readonly v: 1; readonly s: string } {
  if (typeof value !== 'object' || value === null) return false;

  const claims = value as Record<string, unknown>;

  return (
    claims.v === TOKEN_VERSION &&
    claims.s === TOKEN_SCOPE &&
    typeof claims.nonce === 'string' &&
    NONCE_PATTERN.test(claims.nonce) &&
    typeof claims.attachmentId === 'string' &&
    UUID_PATTERN.test(claims.attachmentId) &&
    typeof claims.viewerUserId === 'string' &&
    UUID_PATTERN.test(claims.viewerUserId) &&
    typeof claims.exp === 'number' &&
    Number.isInteger(claims.exp)
  );
}

/** Mints one download token; the caller only has to say how long it lives. */
export function issueSupportDownloadToken(input: IssueSupportDownloadInput): IssuedSupportDownload {
  const payload = {
    v: TOKEN_VERSION,
    s: TOKEN_SCOPE,
    nonce: randomBytes(NONCE_BYTES).toString('base64url'),
    attachmentId: input.attachmentId,
    viewerUserId: input.viewerUserId,
    exp: Math.floor(input.nowMs / 1_000) + SUPPORT_DOWNLOAD_TTL_SECONDS,
  };
  const payloadSegment = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = sign(input.secret, payloadSegment).toString('base64url');

  return {
    token: `${payloadSegment}.${signature}`,
    expiresInSeconds: SUPPORT_DOWNLOAD_TTL_SECONDS,
  };
}

/**
 * Checks signature, scope, shape and expiry, in that order, and returns the
 * claims or `null`. Every failure is the same `null`: a caller learns nothing
 * about why a link was refused.
 */
export function verifySupportDownloadToken(input: {
  readonly secret: string;
  readonly token: unknown;
  readonly nowMs: number;
}): SupportDownloadClaims | null {
  const { secret, token, nowMs } = input;

  if (
    typeof token !== 'string' ||
    token.length === 0 ||
    token.length > SUPPORT_DOWNLOAD_TOKEN_MAX_LENGTH
  ) {
    return null;
  }

  const parts = token.split('.');

  if (parts.length !== 2) return null;

  const [payloadSegment, signatureSegment] = parts as [string, string];

  if (!SEGMENT_PATTERN.test(payloadSegment) || !SEGMENT_PATTERN.test(signatureSegment)) {
    return null;
  }

  const signature = Buffer.from(signatureSegment, 'base64url');
  const expected = sign(secret, payloadSegment);

  if (signature.length !== SIGNATURE_BYTES || !timingSafeEqual(signature, expected)) return null;

  let decoded: unknown;

  try {
    decoded = JSON.parse(Buffer.from(payloadSegment, 'base64url').toString('utf8'));
  } catch {
    return null;
  }

  if (!isClaims(decoded)) return null;

  if (decoded.exp <= Math.floor(nowMs / 1_000)) return null;

  return {
    nonce: decoded.nonce,
    attachmentId: decoded.attachmentId,
    viewerUserId: decoded.viewerUserId,
    exp: decoded.exp,
  };
}
