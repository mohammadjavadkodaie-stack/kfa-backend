import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * The signed link that is the only way to stream a clip or its poster.
 *
 * For the same reason as the support attachment link, it carries identifiers and
 * an expiry and nothing else: no object key, no size, no caption. It names a
 * scope (`video_play`) no other token family uses, so a document or support link
 * can never be redeemed here. A ten-minute life lets a browser seek, pause and
 * resume without asking for a new link for every byte, and `no-store` keeps the
 * URL out of every cache it passes.
 */

export const VIDEO_PLAYBACK_TOKEN_SCOPE = 'video_play';
const TOKEN_VERSION = 1;
const SIGNATURE_BYTES = 32;
const NONCE_BYTES = 16;
const NONCE_PATTERN = /^[A-Za-z0-9_-]{22}$/u;
const SEGMENT_PATTERN = /^[A-Za-z0-9_-]+$/u;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
export const VIDEO_TOKEN_MAX_LENGTH = 2048;

export type VideoAsset = 'video' | 'poster';

export interface VideoPlaybackClaims {
  readonly nonce: string;
  readonly videoId: string;
  readonly asset: VideoAsset;
  /** True only for a link the owner minted on their own clip, whatever its status. */
  readonly owner: boolean;
  /** Seconds since the epoch. */
  readonly exp: number;
}

function sign(secret: string, payloadSegment: string): Buffer {
  return createHmac('sha256', secret).update(payloadSegment, 'utf8').digest();
}

function isClaims(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;

  const claims = value as Record<string, unknown>;

  return (
    claims.v === TOKEN_VERSION &&
    claims.s === VIDEO_PLAYBACK_TOKEN_SCOPE &&
    typeof claims.nonce === 'string' &&
    NONCE_PATTERN.test(claims.nonce) &&
    typeof claims.videoId === 'string' &&
    UUID_PATTERN.test(claims.videoId) &&
    (claims.asset === 'video' || claims.asset === 'poster') &&
    typeof claims.owner === 'boolean' &&
    typeof claims.exp === 'number' &&
    Number.isInteger(claims.exp)
  );
}

export function issueVideoPlaybackToken(input: {
  readonly secret: string;
  readonly videoId: string;
  readonly asset: VideoAsset;
  readonly owner: boolean;
  readonly ttlSeconds: number;
  readonly nowMs: number;
}): string {
  const payload = {
    v: TOKEN_VERSION,
    s: VIDEO_PLAYBACK_TOKEN_SCOPE,
    nonce: randomBytes(NONCE_BYTES).toString('base64url'),
    videoId: input.videoId,
    asset: input.asset,
    owner: input.owner,
    exp: Math.floor(input.nowMs / 1_000) + input.ttlSeconds,
  };
  const payloadSegment = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = sign(input.secret, payloadSegment).toString('base64url');

  return `${payloadSegment}.${signature}`;
}

/** Signature, scope, shape and expiry, in that order; every failure is the same null. */
export function verifyVideoPlaybackToken(input: {
  readonly secret: string;
  readonly token: unknown;
  readonly nowMs: number;
}): VideoPlaybackClaims | null {
  const { secret, token, nowMs } = input;

  if (typeof token !== 'string' || token.length === 0 || token.length > VIDEO_TOKEN_MAX_LENGTH) {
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

  const claims = decoded as {
    nonce: string;
    videoId: string;
    asset: VideoAsset;
    owner: boolean;
    exp: number;
  };

  if (claims.exp <= Math.floor(nowMs / 1_000)) return null;

  return {
    nonce: claims.nonce,
    videoId: claims.videoId,
    asset: claims.asset,
    owner: claims.owner,
    exp: claims.exp,
  };
}

/** One parsed `Range` header: the bytes a player asked for. */
export interface ByteRange {
  readonly start: number;
  readonly end: number;
}

/**
 * RFC 7233, the one form a browser sends for a video: `bytes=start-end`,
 * `bytes=start-` or `bytes=-suffix`. Anything else - multiple ranges, a reversed
 * span, a start past the end - is refused instead of guessed, so a malformed
 * header cannot make the server read the whole object.
 */
export function parseRange(header: string | undefined, size: number): ByteRange | null {
  if (header === undefined || size <= 0) return null;

  const match = /^bytes=(\d{0,12})-(\d{0,12})$/u.exec(header.trim());

  if (match === null) return null;

  const [, rawStart = '', rawEnd = ''] = match;

  if (rawStart === '' && rawEnd === '') return null;

  if (rawStart === '') {
    const suffix = Number(rawEnd);

    if (!Number.isInteger(suffix) || suffix <= 0) return null;

    return { start: Math.max(0, size - suffix), end: size - 1 };
  }

  const start = Number(rawStart);
  const end = rawEnd === '' ? size - 1 : Number(rawEnd);

  if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
  if (start >= size || end < start) return null;

  return { start, end: Math.min(end, size - 1) };
}
