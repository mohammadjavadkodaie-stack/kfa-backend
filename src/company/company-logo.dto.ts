import {
  BadRequestException,
  PayloadTooLargeException,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';

/**
 * The logo of a company, read from the raw request body (stage 26).
 *
 * The rules mirror the hero picture upload: JPEG, PNG or WebP only, the type is
 * detected from the first bytes (the declared header is never trusted), and the
 * picture is capped at 2 MiB - a company logo is a small badge, not a poster.
 */
export const MAX_COMPANY_LOGO_BYTES = 2 * 1024 * 1024;

/** The picture types the logo route reads; the raw reader is bound to this list. */
export const COMPANY_LOGO_MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export type CompanyLogoType = (typeof COMPANY_LOGO_MEDIA_TYPES)[number];

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);
/** `RIFF`, four size bytes, then the `WEBP` form name. */
const WEBP_RIFF = Buffer.from('RIFF', 'latin1');
const WEBP_FORM = Buffer.from('WEBP', 'latin1');

/** The real type of the bytes; the declared header is never trusted. */
export function detectCompanyLogoType(bytes: Buffer): CompanyLogoType | null {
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

export interface CompanyLogoUpload {
  readonly bytes: Buffer;
  readonly contentType: CompanyLogoType;
}

/**
 * The picture of one company, read from the raw body. A body that is not a
 * buffer is the generic 400, an oversized one a 413, unknown bytes a 415 and a
 * declared type that disagrees with the bytes a 422 - the same answers the
 * other uploads in the API give.
 */
export function parseCompanyLogoBody(request: {
  body?: unknown;
  headers: Record<string, unknown>;
}): CompanyLogoUpload {
  const bytes = request.body;

  if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new BadRequestException();
  if (bytes.length > MAX_COMPANY_LOGO_BYTES) throw new PayloadTooLargeException();

  const detected = detectCompanyLogoType(bytes);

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
