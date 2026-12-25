import {
  BadRequestException,
  PayloadTooLargeException,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';

/**
 * The optional picture of one news item, read from the raw request body
 * (stage 28). JPEG, PNG or WebP only, the type detected from the first bytes
 * and capped at 2 MiB - the same rules as a company logo.
 */
export const MAX_NEWS_IMAGE_BYTES = 2 * 1024 * 1024;

export const NEWS_IMAGE_MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export type NewsImageType = (typeof NEWS_IMAGE_MEDIA_TYPES)[number];

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);
/** `RIFF`, four size bytes, then the `WEBP` form name. */
const WEBP_RIFF = Buffer.from('RIFF', 'latin1');
const WEBP_FORM = Buffer.from('WEBP', 'latin1');

/** The real type of the bytes; the declared header is never trusted. */
export function detectNewsImageType(bytes: Buffer): NewsImageType | null {
  if (bytes.length >= PNG_SIGNATURE.length && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return 'image/png';
  }

  if (bytes.length >= JPEG_SIGNATURE.length && bytes.subarray(0, 3).equals(JPEG_SIGNATURE)) {
    return 'image/jpeg';
  }

  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).equals(WEBP_RIFF) &&
    bytes.subarray(8, 12).equals(WEBP_FORM)
  ) {
    return 'image/webp';
  }

  return null;
}

export interface NewsImageUpload {
  readonly bytes: Buffer;
  readonly contentType: NewsImageType;
}

/**
 * The picture, read from the raw body. A body that is not a buffer is the
 * generic 400, an oversized one a 413, unknown bytes a 415 and a declared type
 * that disagrees with the bytes a 422.
 */
export function parseNewsImageBody(request: {
  body?: unknown;
  headers: Record<string, unknown>;
}): NewsImageUpload {
  const bytes = request.body;

  if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new BadRequestException();
  if (bytes.length > MAX_NEWS_IMAGE_BYTES) throw new PayloadTooLargeException();

  const detected = detectNewsImageType(bytes);

  if (detected === null) throw new UnsupportedMediaTypeException();

  const declared = String(request.headers['content-type'] ?? '')
    .split(';')[0]
    ?.trim()
    .toLowerCase();

  if (declared !== undefined && declared !== '' && declared !== detected) {
    throw new UnprocessableEntityException();
  }

  return { bytes, contentType: detected };
}
