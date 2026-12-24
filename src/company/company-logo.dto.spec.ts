import {
  BadRequestException,
  PayloadTooLargeException,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import {
  detectCompanyLogoType,
  MAX_COMPANY_LOGO_BYTES,
  parseCompanyLogoBody,
} from './company-logo.dto';

/**
 * The logo upload gate: the type is read from the bytes, the declared header
 * has to agree with them, and anything that is not a small picture is refused
 * with the same status the other uploads of the API answer.
 */

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const WEBP = Buffer.concat([
  Buffer.from('RIFF', 'latin1'),
  Buffer.from([0x10, 0x00, 0x00, 0x00]),
  Buffer.from('WEBPVP8 ', 'latin1'),
]);

describe('company logo DTO', () => {
  it('names the three picture types by their first bytes', () => {
    expect(detectCompanyLogoType(JPEG)).toBe('image/jpeg');
    expect(detectCompanyLogoType(PNG)).toBe('image/png');
    expect(detectCompanyLogoType(WEBP)).toBe('image/webp');
    expect(detectCompanyLogoType(Buffer.from('<svg></svg>'))).toBeNull();
  });

  it('accepts a matching declared type and refuses a disagreeing one', () => {
    expect(parseCompanyLogoBody({ body: PNG, headers: { 'content-type': 'image/png' } })).toEqual({
      bytes: PNG,
      contentType: 'image/png',
    });

    expect(() =>
      parseCompanyLogoBody({ body: PNG, headers: { 'content-type': 'image/jpeg' } }),
    ).toThrow(UnprocessableEntityException);

    // Parameters and case do not change the media type.
    expect(
      parseCompanyLogoBody({
        body: JPEG,
        headers: { 'content-type': 'IMAGE/JPEG; charset=binary' },
      }).contentType,
    ).toBe('image/jpeg');
  });

  it('answers 400 for a body that is not a buffer and 415 for unknown bytes', () => {
    expect(() => parseCompanyLogoBody({ body: undefined, headers: {} })).toThrow(
      BadRequestException,
    );
    expect(() => parseCompanyLogoBody({ body: { bytes: 'x' }, headers: {} })).toThrow(
      BadRequestException,
    );
    expect(() => parseCompanyLogoBody({ body: Buffer.from('GIF89a......'), headers: {} })).toThrow(
      UnsupportedMediaTypeException,
    );
  });

  it('answers 413 at the cap and accepts a picture exactly at it', () => {
    const atCap = Buffer.concat([JPEG, Buffer.alloc(MAX_COMPANY_LOGO_BYTES - JPEG.length)]);

    expect(parseCompanyLogoBody({ body: atCap, headers: {} }).contentType).toBe('image/jpeg');
    expect(() =>
      parseCompanyLogoBody({
        body: Buffer.concat([atCap, Buffer.from([0x00])]),
        headers: {},
      }),
    ).toThrow(PayloadTooLargeException);
  });
});
