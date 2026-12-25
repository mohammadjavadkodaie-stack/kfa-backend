import { NotFoundException } from '@nestjs/common';
import type { NewsImageRow, NewsItemRow, NewsRepository } from './news.repository';
import { PublicNewsService } from './public-news.service';

/**
 * The public news read: the reader's language wins, a missing field falls back
 * to Persian field by field, only the resolved text leaves the API, and a
 * malformed id is the same 404 as a missing item.
 */

const ROW: NewsItemRow = {
  id: '66666666-6666-4666-8666-666666666666',
  publishedAt: new Date('2026-12-20T00:00:00.000Z'),
  titleFa: 'قهرمانی تیم KFA',
  summaryFa: 'خلاصه فارسی.',
  bodyFa: 'متن فارسی خبر.',
  titleEn: 'KFA team wins',
  summaryEn: null,
  bodyEn: null,
  titleTr: null,
  summaryTr: null,
  bodyTr: null,
  titleAr: null,
  summaryAr: null,
  bodyAr: null,
  createdById: '11111111-1111-4111-8111-111111111111',
  updatedById: '11111111-1111-4111-8111-111111111111',
  createdAt: new Date('2026-12-20T10:00:00.000Z'),
  updatedAt: new Date('2026-12-20T10:00:00.000Z'),
  imageUpdatedAt: null,
};

function fakeRepository(rows: NewsItemRow[], image: NewsImageRow | null = null): NewsRepository {
  return {
    list: jest.fn(async (limit: number) => rows.slice(0, limit)),
    findById: jest.fn(async (id: string) => rows.find((row) => row.id === id) ?? null),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    upsertImage: jest.fn(),
    deleteImage: jest.fn(),
    findImageById: jest.fn(async () => image),
  } as unknown as NewsRepository;
}

describe('PublicNewsService', () => {
  it('serves the Persian text for the Persian reader and nothing staff-only', async () => {
    const service = new PublicNewsService(fakeRepository([ROW]));

    const page = await service.list({ limit: 20, locale: 'fa' });

    expect(page).toEqual({
      items: [
        {
          id: ROW.id,
          title: ROW.titleFa,
          summary: ROW.summaryFa,
          body: ROW.bodyFa,
          publishedAt: '2026-12-20',
          imageUrl: null,
        },
      ],
      nextCursor: null,
    });
    expect(page.items[0]).not.toHaveProperty('createdById');
    expect(page.items[0]).not.toHaveProperty('titleEn');
  });

  it('falls back to Persian field by field when a language is half filled', async () => {
    const service = new PublicNewsService(fakeRepository([ROW]));

    const english = await service.read(ROW.id, 'en');

    // English has a title only: summary and body come from Persian.
    expect(english.title).toBe('KFA team wins');
    expect(english.summary).toBe(ROW.summaryFa);
    expect(english.body).toBe(ROW.bodyFa);

    const turkish = await service.read(ROW.id, 'tr');

    // Turkish has nothing: all three fields come from Persian.
    expect(turkish.title).toBe(ROW.titleFa);
    expect(turkish.body).toBe(ROW.bodyFa);
  });

  it('serves a poster-only item with a null body in every language', async () => {
    const posterOnly: NewsItemRow = { ...ROW, summaryFa: null, bodyFa: null };
    const service = new PublicNewsService(fakeRepository([posterOnly]));

    const persian = await service.read(posterOnly.id, 'fa');
    const english = await service.read(posterOnly.id, 'en');

    expect(persian.body).toBeNull();
    expect(persian.summary).toBeNull();
    expect(persian.title).toBe(ROW.titleFa);
    // English has a title only; a missing Persian body is never an empty string.
    expect(english.title).toBe('KFA team wins');
    expect(english.body).toBeNull();
  });

  it('takes one extra row as the sign of a next page and names its id', async () => {
    const second = { ...ROW, id: '88888888-8888-4888-8888-888888888888' };
    const service = new PublicNewsService(fakeRepository([ROW, second]));

    const page = await service.list({ limit: 1, locale: 'fa' });

    expect(page.items.map((item) => item.id)).toEqual([ROW.id]);
    expect(page.nextCursor).toBe(ROW.id);
  });

  it('adds a versioned picture path only when the item has a picture', async () => {
    const withImage: NewsItemRow = { ...ROW, imageUpdatedAt: new Date('2026-12-21T10:00:00.000Z') };
    const service = new PublicNewsService(fakeRepository([withImage]));

    const item = await service.read(withImage.id, 'fa');
    const version = Math.floor(new Date('2026-12-21T10:00:00.000Z').getTime() / 1_000);

    expect(item.imageUrl).toBe(`/public/news/${withImage.id}/image?v=${version}`);
  });

  it('answers 404 for a malformed id and for a missing item alike', async () => {
    const service = new PublicNewsService(fakeRepository([ROW]));

    await expect(service.read('not-a-uuid', 'fa')).rejects.toThrow(NotFoundException);
    await expect(service.read('88888888-8888-4888-8888-888888888888', 'fa')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('serves the picture bytes only for an existing item', async () => {
    const image: NewsImageRow = {
      bytes: Buffer.from([1, 2, 3]),
      contentType: 'image/jpeg',
      sizeBytes: 3,
      sha256: 'a'.repeat(64),
      updatedAt: new Date('2026-12-21T10:00:00.000Z'),
    };
    const service = new PublicNewsService(fakeRepository([ROW], image));

    await expect(service.image(ROW.id)).resolves.toEqual(image);
    await expect(service.image('../../etc/passwd')).resolves.toBeNull();
  });
});
