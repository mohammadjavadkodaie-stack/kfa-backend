import { BadRequestException } from '@nestjs/common';
import {
  archiveCreateSchema,
  archiveUpdateSchema,
  isArchiveId,
  parseArchiveCreate,
  parseArchiveUpdate,
  parsePublicArchiveQuery,
  publicArchiveQuerySchema,
} from './archive.dto';

/**
 * The wire gate of the archive: a YouTube link becomes an eleven character id,
 * text is plain text, the event day is a real calendar day, and every schema is
 * a strict object.
 */

const VIDEO_ID = 'dQw4w9WgXcQ';

const VALID = {
  title: 'Final: KFA Championship 2026',
  description: 'The full final bout from Istanbul.',
  videoUrl: `https://www.youtube.com/watch?v=${VIDEO_ID}`,
  eventDate: '2026-05-04',
};

describe('archive DTO', () => {
  describe('create', () => {
    it('accepts the pasted link forms the live switch accepts and stores the id', () => {
      for (const videoUrl of [
        VIDEO_ID,
        `https://youtu.be/${VIDEO_ID}`,
        `https://www.youtube.com/live/${VIDEO_ID}`,
        `https://www.youtube.com/shorts/${VIDEO_ID}`,
        `https://www.youtube.com/embed/${VIDEO_ID}`,
        `youtube.com/watch?v=${VIDEO_ID}&t=42s`,
      ]) {
        const parsed = parseArchiveCreate({ ...VALID, videoUrl });

        expect(parsed.videoId).toBe(VIDEO_ID);
      }
    });

    it('turns the event day into a UTC midnight Date and keeps the text', () => {
      const parsed = parseArchiveCreate(VALID);

      expect(parsed).toEqual({
        title: VALID.title,
        description: VALID.description,
        videoId: VIDEO_ID,
        eventDate: new Date('2026-05-04T00:00:00.000Z'),
      });
    });

    it('accepts a card without a description', () => {
      const parsed = parseArchiveCreate({ ...VALID, description: undefined });

      expect(parsed.description).toBeNull();
      expect(parseArchiveCreate({ ...VALID, description: null }).description).toBeNull();
    });

    it('refuses a link that is not a YouTube video', () => {
      for (const videoUrl of [
        'https://vimeo.com/123',
        'https://www.youtube.com.example.net/watch?v=dQw4w9WgXcQ',
        'https://www.youtube.com/playlist?list=PL123',
        'https://www.youtube.com/watch?v=short',
        'javascript:alert(1)',
        '',
      ]) {
        expect(() => parseArchiveCreate({ ...VALID, videoUrl })).toThrow(BadRequestException);
      }
    });

    it('refuses markup, control characters, a blank title and a bad calendar day', () => {
      expect(() => parseArchiveCreate({ ...VALID, title: '<b>Final</b>' })).toThrow(
        BadRequestException,
      );
      expect(() => parseArchiveCreate({ ...VALID, title: '   ' })).toThrow(BadRequestException);
      expect(() => parseArchiveCreate({ ...VALID, title: 'a'.repeat(161) })).toThrow(
        BadRequestException,
      );
      expect(() => parseArchiveCreate({ ...VALID, description: 'line\nbreak' })).toThrow(
        BadRequestException,
      );
      expect(() => parseArchiveCreate({ ...VALID, eventDate: '2026-02-30' })).toThrow(
        BadRequestException,
      );
      expect(() => parseArchiveCreate({ ...VALID, eventDate: '04/05/2026' })).toThrow(
        BadRequestException,
      );
    });

    it('refuses an undeclared key and an empty body', () => {
      expect(archiveCreateSchema.safeParse({ ...VALID, videoId: VIDEO_ID }).success).toBe(false);
      expect(archiveCreateSchema.safeParse({ ...VALID, id: VIDEO_ID }).success).toBe(false);
      expect(() => parseArchiveCreate({})).toThrow(BadRequestException);
    });
  });

  describe('update', () => {
    it('accepts one field and the parsed video id', () => {
      expect(parseArchiveUpdate({ title: 'Final (replay)' })).toEqual({ title: 'Final (replay)' });
      expect(parseArchiveUpdate({ videoUrl: `https://youtu.be/${VIDEO_ID}` })).toEqual({
        videoId: VIDEO_ID,
      });
      expect(parseArchiveUpdate({ description: null })).toEqual({ description: null });
      expect(parseArchiveUpdate({ eventDate: '2026-06-01' })).toEqual({
        eventDate: new Date('2026-06-01T00:00:00.000Z'),
      });
    });

    it('refuses an empty body, an undeclared key and a bad link', () => {
      expect(() => parseArchiveUpdate({})).toThrow(BadRequestException);
      expect(() => parseArchiveUpdate({ videoId: VIDEO_ID })).toThrow(BadRequestException);
      expect(() => parseArchiveUpdate({ videoUrl: 'https://example.org/watch' })).toThrow(
        BadRequestException,
      );
      expect(archiveUpdateSchema.safeParse({ eventDate: '2026-13-01' }).success).toBe(false);
    });
  });

  describe('public query and path', () => {
    it('defaults the page to twenty and caps it at fifty', () => {
      expect(parsePublicArchiveQuery({})).toEqual({ limit: 20, locale: 'fa' });
      expect(parsePublicArchiveQuery({ limit: '50' })).toEqual({ limit: 50, locale: 'fa' });
      expect(parsePublicArchiveQuery({ locale: 'en' })).toEqual({ limit: 20, locale: 'en' });
      expect(() => parsePublicArchiveQuery({ locale: 'de' })).toThrow(BadRequestException);
      expect(() => parsePublicArchiveQuery({ limit: '0' })).toThrow(BadRequestException);
      expect(() => parsePublicArchiveQuery({ limit: '51' })).toThrow(BadRequestException);
      expect(() => parsePublicArchiveQuery({ page: '2' })).toThrow(BadRequestException);
    });

    it('takes a uuid cursor and nothing else', () => {
      const id = '33333333-3333-4333-8333-333333333333';

      expect(parsePublicArchiveQuery({ cursor: id })).toEqual({
        limit: 20,
        cursor: id,
        locale: 'fa',
      });
      expect(publicArchiveQuerySchema.safeParse({ cursor: 'abc' }).success).toBe(false);
    });

    it('knows a uuid from anything else', () => {
      expect(isArchiveId('33333333-3333-4333-8333-333333333333')).toBe(true);
      expect(isArchiveId('33333333')).toBe(false);
      expect(isArchiveId(undefined)).toBe(false);
    });
  });
});
