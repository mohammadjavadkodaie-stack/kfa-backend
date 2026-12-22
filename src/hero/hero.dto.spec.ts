import {
  BadRequestException,
  PayloadTooLargeException,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';

import {
  cleanHeroText,
  detectHeroImageType,
  isSafeHeroHref,
  parseHeroImageBody,
  parseHeroSlideCreate,
  parseHeroSlideId,
  parseHeroSlideOrder,
  parseHeroSlideUpdate,
} from './hero.dto';

const ISO = '2027-05-14T09:30:00.000Z';

function slide(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: '  مسابقات   قهرمانی  ',
    subtitle: null,
    ctaLabel: null,
    ctaHref: null,
    countdownAt: null,
    enabled: true,
    ...overrides,
  };
}

describe('hero dto', () => {
  describe('cleanHeroText', () => {
    it('flattens whitespace and control characters into one line', () => {
      expect(cleanHeroText('  یک\n\n  تیتر\tتازه ')).toBe('یک تیتر تازه');
    });
  });

  describe('isSafeHeroHref', () => {
    it.each(['/', '/ranking', '/events#calendar', '/athletes/r-01?tab=videos'])(
      'accepts the site path %s',
      (href) => {
        expect(isSafeHeroHref(href)).toBe(true);
      },
    );

    it.each([
      '',
      'ranking',
      '//evil.example',
      'https://evil.example',
      'javascript:alert(1)',
      '/ranking\\..\\admin',
      '/rank ing',
    ])('refuses %s', (href) => {
      expect(isSafeHeroHref(href)).toBe(false);
    });
  });

  describe('parseHeroSlideCreate', () => {
    it('normalises the title and clears blank optional text', () => {
      expect(parseHeroSlideCreate(slide({ subtitle: '   ', ctaLabel: '', ctaHref: '' }))).toEqual({
        title: 'مسابقات قهرمانی',
        subtitle: null,
        ctaLabel: null,
        ctaHref: null,
        countdownAt: null,
        enabled: true,
      });
    });

    it('keeps a button when both halves are present', () => {
      const parsed = parseHeroSlideCreate(
        slide({ ctaLabel: 'رنکینگ را ببین', ctaHref: '/ranking' }),
      );

      expect(parsed.ctaLabel).toBe('رنکینگ را ببین');
      expect(parsed.ctaHref).toBe('/ranking');
    });

    it('turns the countdown instant into a date', () => {
      const parsed = parseHeroSlideCreate(slide({ countdownAt: ISO }));

      expect(parsed.countdownAt?.toISOString()).toBe(ISO);
    });

    it('refuses a blank title', () => {
      expect(() => parseHeroSlideCreate(slide({ title: '   ' }))).toThrow(BadRequestException);
    });

    it('refuses a missing field and an unknown key', () => {
      const { enabled: _enabled, ...withoutEnabled } = slide();

      expect(() => parseHeroSlideCreate(withoutEnabled)).toThrow(BadRequestException);
      expect(() => parseHeroSlideCreate(slide({ extra: 1 }))).toThrow(BadRequestException);
    });

    it('refuses half a button', () => {
      expect(() => parseHeroSlideCreate(slide({ ctaLabel: 'کلیک' }))).toThrow(BadRequestException);
      expect(() => parseHeroSlideCreate(slide({ ctaHref: '/ranking' }))).toThrow(
        BadRequestException,
      );
    });

    it('refuses a button that would leave the site', () => {
      expect(() =>
        parseHeroSlideCreate(slide({ ctaLabel: 'کلیک', ctaHref: '//evil.example' })),
      ).toThrow(BadRequestException);
    });

    it('refuses a long title', () => {
      expect(() => parseHeroSlideCreate(slide({ title: 'ا'.repeat(121) }))).toThrow(
        BadRequestException,
      );
    });
  });

  describe('parseHeroSlideUpdate', () => {
    it('keeps "not sent" apart from "cleared"', () => {
      const patch = parseHeroSlideUpdate({ subtitle: null, title: ' تازه ' });

      expect(patch).toEqual({ title: 'تازه', subtitle: null });
    });

    it('refuses an empty edit', () => {
      expect(() => parseHeroSlideUpdate({})).toThrow(BadRequestException);
    });

    it('refuses an unsafe button address', () => {
      expect(() => parseHeroSlideUpdate({ ctaHref: 'javascript:alert(1)' })).toThrow(
        BadRequestException,
      );
    });

    it('reads a cleared countdown', () => {
      expect(parseHeroSlideUpdate({ countdownAt: null })).toEqual({ countdownAt: null });
    });
  });

  describe('parseHeroSlideOrder', () => {
    const a = '11111111-1111-4111-8111-111111111111';
    const b = '22222222-2222-4222-8222-222222222222';

    it('accepts a complete list', () => {
      expect(parseHeroSlideOrder({ ids: [b, a] })).toEqual([b, a]);
    });

    it('refuses a repeated id', () => {
      expect(() => parseHeroSlideOrder({ ids: [a, a] })).toThrow(BadRequestException);
    });

    it('refuses an empty list and a malformed id', () => {
      expect(() => parseHeroSlideOrder({ ids: [] })).toThrow(BadRequestException);
      expect(() => parseHeroSlideOrder({ ids: ['nope'] })).toThrow(BadRequestException);
    });
  });

  describe('parseHeroSlideId', () => {
    it('accepts a uuid and refuses anything else', () => {
      expect(parseHeroSlideId('11111111-1111-4111-8111-111111111111')).toBe(
        '11111111-1111-4111-8111-111111111111',
      );
      expect(() => parseHeroSlideId('1')).toThrow(BadRequestException);
    });
  });

  describe('hero pictures', () => {
    const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
    const PNG = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(64),
    ]);
    const WEBP = Buffer.concat([
      Buffer.from('RIFF'),
      Buffer.alloc(4),
      Buffer.from('WEBPVP8 '),
      Buffer.alloc(64),
    ]);

    it('reads the format from the bytes', () => {
      expect(detectHeroImageType(JPEG)).toBe('image/jpeg');
      expect(detectHeroImageType(PNG)).toBe('image/png');
      expect(detectHeroImageType(WEBP)).toBe('image/webp');
      expect(detectHeroImageType(Buffer.from('GIF89a'))).toBeNull();
    });

    it('accepts a picture that agrees with its declared type', () => {
      expect(parseHeroImageBody({ body: PNG, headers: { 'content-type': 'image/png' } })).toEqual({
        bytes: PNG,
        contentType: 'image/png',
      });
      expect(parseHeroImageBody({ body: WEBP, headers: { 'content-type': 'image/webp' } })).toEqual(
        { bytes: WEBP, contentType: 'image/webp' },
      );
    });

    it('refuses a declared type that contradicts the bytes', () => {
      expect(() =>
        parseHeroImageBody({ body: JPEG, headers: { 'content-type': 'image/png' } }),
      ).toThrow(UnprocessableEntityException);
      expect(() =>
        parseHeroImageBody({ body: WEBP, headers: { 'content-type': 'image/png' } }),
      ).toThrow(UnprocessableEntityException);
    });

    it('refuses an unknown format, an empty body and a JSON body', () => {
      expect(() => parseHeroImageBody({ body: Buffer.from('GIF89a'), headers: {} })).toThrow(
        UnsupportedMediaTypeException,
      );
      expect(() => parseHeroImageBody({ body: Buffer.alloc(0), headers: {} })).toThrow(
        BadRequestException,
      );
      expect(() => parseHeroImageBody({ body: { title: 'x' }, headers: {} })).toThrow(
        BadRequestException,
      );
    });

    it('refuses a body past the cap', () => {
      expect(() =>
        parseHeroImageBody({
          body: Buffer.concat([PNG, Buffer.alloc(4 * 1024 * 1024)]),
          headers: { 'content-type': 'image/png' },
        }),
      ).toThrow(PayloadTooLargeException);
    });
  });
});
