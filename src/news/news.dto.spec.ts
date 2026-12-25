import { BadRequestException } from '@nestjs/common';
import {
  isNewsId,
  NEWS_LANGUAGES,
  newsCreateSchema,
  newsUpdateSchema,
  parseNewsCreate,
  parseNewsUpdate,
  parsePublicNewsItemQuery,
  parsePublicNewsQuery,
} from './news.dto';

/**
 * The wire gate of the news routes: the Persian title is required, every other
 * text - the summary and the body of all four languages included - is optional,
 * text is plain text (a body may hold line breaks), the publishing day is a
 * real calendar day and every schema is a strict object.
 */

const VALID = {
  publishedAt: '2026-12-20',
  titleFa: 'قهرمانی تیم KFA در استانبول',
  summaryFa: 'خلاصه‌ای کوتاه از خبر.',
  bodyFa: 'پاراگراف اول.\nپاراگراف دوم.',
};

describe('news DTO', () => {
  it('covers all four languages', () => {
    expect(NEWS_LANGUAGES).toEqual(['fa', 'en', 'tr', 'ar']);
  });

  describe('create', () => {
    it('accepts the Persian triple and leaves the other languages null', () => {
      const parsed = parseNewsCreate(VALID);

      expect(parsed).toEqual({
        publishedAt: new Date('2026-12-20T00:00:00.000Z'),
        titleFa: VALID.titleFa,
        summaryFa: VALID.summaryFa,
        bodyFa: VALID.bodyFa,
        titleEn: null,
        summaryEn: null,
        bodyEn: null,
        titleTr: null,
        summaryTr: null,
        bodyTr: null,
        titleAr: null,
        summaryAr: null,
        bodyAr: null,
      });
    });

    it('accepts a full four-language item and trims the text', () => {
      const parsed = parseNewsCreate({
        ...VALID,
        titleEn: '  KFA team wins in Istanbul  ',
        bodyEn: 'First paragraph.\nSecond paragraph.',
        titleTr: 'KFA takımı İstanbul’da şampiyon',
        bodyTr: 'Birinci paragraf.\nİkinci paragraf.',
        titleAr: 'فريق KFA بطل إسطنبول',
        bodyAr: 'الفقرة الأولى.\nالفقرة الثانية.',
      });

      expect(parsed.titleEn).toBe('KFA team wins in Istanbul');
      expect(parsed.bodyAr).toContain('\n');
      expect(parsed.titleTr).toBe('KFA takımı İstanbul’da şampiyon');
    });

    it('accepts a poster-only item: a Persian title and no body at all', () => {
      const parsed = parseNewsCreate({
        publishedAt: VALID.publishedAt,
        titleFa: VALID.titleFa,
      });

      expect(parsed.bodyFa).toBeNull();
      expect(parsed.summaryFa).toBeNull();
      expect(parsed.titleFa).toBe(VALID.titleFa);
    });

    it('requires the Persian title and refuses markup or control characters', () => {
      expect(() => parseNewsCreate({ ...VALID, titleFa: undefined })).toThrow(BadRequestException);
      expect(() => parseNewsCreate({ ...VALID, bodyFa: '   ' })).toThrow(BadRequestException);
      expect(() => parseNewsCreate({ ...VALID, titleFa: '<b>x</b>' })).toThrow(BadRequestException);
      expect(() => parseNewsCreate({ ...VALID, titleEn: 'line\nbreak' })).toThrow(
        BadRequestException,
      );
      expect(() => parseNewsCreate({ ...VALID, bodyFa: 'bad\u0007bell' })).toThrow(
        BadRequestException,
      );
      expect(() => parseNewsCreate({ ...VALID, publishedAt: '2026-02-30' })).toThrow(
        BadRequestException,
      );
    });

    it('refuses an undeclared key and a missing Persian column', () => {
      expect(newsCreateSchema.safeParse({ ...VALID, slug: 'x' }).success).toBe(false);
      expect(() => parseNewsCreate({ publishedAt: VALID.publishedAt })).toThrow(
        BadRequestException,
      );
    });
  });

  describe('update', () => {
    it('accepts one field, including clearing an optional language', () => {
      expect(parseNewsUpdate({ titleEn: 'New title' })).toEqual({ titleEn: 'New title' });
      expect(parseNewsUpdate({ bodyTr: null })).toEqual({ bodyTr: null });
      expect(parseNewsUpdate({ publishedAt: '2026-12-21' })).toEqual({
        publishedAt: new Date('2026-12-21T00:00:00.000Z'),
      });
    });

    it('lets a patch clear the Persian body as well as an optional language', () => {
      expect(parseNewsUpdate({ bodyFa: null })).toEqual({ bodyFa: null });
    });

    it('refuses an empty patch, a blank required title and an undeclared key', () => {
      expect(() => parseNewsUpdate({})).toThrow(BadRequestException);
      expect(newsUpdateSchema.safeParse({ titleFa: null }).success).toBe(false);
      expect(newsUpdateSchema.safeParse({ titleFa: '   ' }).success).toBe(false);
      expect(newsUpdateSchema.safeParse({ id: VALID.publishedAt }).success).toBe(false);
    });
  });

  describe('public query and path', () => {
    it('defaults to twenty items in Persian', () => {
      expect(parsePublicNewsQuery({})).toEqual({ limit: 20, locale: 'fa' });
      expect(parsePublicNewsQuery({ limit: '10', locale: 'tr' })).toEqual({
        limit: 10,
        locale: 'tr',
      });
      expect(() => parsePublicNewsQuery({ locale: 'de' })).toThrow(BadRequestException);
      expect(() => parsePublicNewsQuery({ limit: '51' })).toThrow(BadRequestException);
      expect(() => parsePublicNewsQuery({ page: '2' })).toThrow(BadRequestException);
    });

    it('takes a uuid cursor and nothing else', () => {
      const id = '66666666-6666-4666-8666-666666666666';

      expect(parsePublicNewsQuery({ cursor: id }).cursor).toBe(id);
      expect(() => parsePublicNewsQuery({ cursor: 'abc' })).toThrow(BadRequestException);
    });

    it('reads the locale of the single item and keeps it closed', () => {
      expect(parsePublicNewsItemQuery({})).toEqual({ locale: 'fa' });
      expect(parsePublicNewsItemQuery({ locale: 'ar' })).toEqual({ locale: 'ar' });
      expect(() => parsePublicNewsItemQuery({ locale: 'fr' })).toThrow(BadRequestException);
      expect(() => parsePublicNewsItemQuery({ unknown: '1' })).toThrow(BadRequestException);
    });

    it('knows a uuid from anything else', () => {
      expect(isNewsId('66666666-6666-4666-8666-666666666666')).toBe(true);
      expect(isNewsId('abc')).toBe(false);
      expect(isNewsId(undefined)).toBe(false);
    });
  });
});
