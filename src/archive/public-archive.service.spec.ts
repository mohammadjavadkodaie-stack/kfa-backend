import { NotFoundException } from '@nestjs/common';
import type { YoutubeService } from '../youtube/youtube.service';
import type { ArchiveVideoRepository, ArchiveVideoRow } from './archive.repository';
import { PublicArchiveService } from './public-archive.service';

/**
 * The public archive read: pages are cut with the extra row, every answer
 * carries the public columns only, and a malformed id is the same 404 as a
 * missing row.
 */

const ROW: ArchiveVideoRow = {
  id: '44444444-4444-4444-8444-444444444444',
  videoId: 'dQw4w9WgXcQ',
  title: 'Final: KFA Championship 2026',
  description: 'The full final bout.',
  eventDate: new Date('2026-05-04T00:00:00.000Z'),
  createdById: '11111111-1111-4111-8111-111111111111',
  updatedById: '11111111-1111-4111-8111-111111111111',
  createdAt: new Date('2026-05-05T10:00:00.000Z'),
  updatedAt: new Date('2026-05-05T10:00:00.000Z'),
};

const ITEM = {
  id: ROW.id,
  title: ROW.title,
  description: ROW.description,
  videoId: ROW.videoId,
  eventDate: '2026-05-04',
};

function fakeRepository(rows: ArchiveVideoRow[]): ArchiveVideoRepository {
  return {
    list: jest.fn(async (limit: number) => rows.slice(0, limit)),
    findById: jest.fn(async (id: string) => rows.find((row) => row.id === id) ?? null),
    findByVideoId: jest.fn(
      async (videoId: string) => rows.find((row) => row.videoId === videoId) ?? null,
    ),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  } as unknown as ArchiveVideoRepository;
}

describe('PublicArchiveService', () => {
  it('answers one page with the public columns only', async () => {
    const repository = fakeRepository([ROW]);
    const service = new PublicArchiveService(repository);

    const page = await service.list({ limit: 20, locale: 'fa' });

    expect(page).toEqual({ items: [ITEM], nextCursor: null, channel: null });
    expect(page.items[0]).not.toHaveProperty('createdById');
    expect(page.items[0]).not.toHaveProperty('updatedById');
    expect(repository.list).toHaveBeenCalledWith(21, undefined);
  });

  it('names the connected channel on the page', async () => {
    const youtube = {
      publicChannel: jest.fn(async () => ({ url: 'https://www.youtube.com/@KFAFightArena' })),
    };
    const service = new PublicArchiveService(
      fakeRepository([ROW]),
      youtube as unknown as YoutubeService,
    );

    const page = await service.list({ limit: 20, locale: 'fa' });

    expect(page.channel).toEqual({ url: 'https://www.youtube.com/@KFAFightArena' });
  });

  it('still answers the page when the channel cannot be read', async () => {
    const youtube = {
      publicChannel: jest.fn().mockRejectedValue(new Error('channel row is unreadable')),
    };
    const service = new PublicArchiveService(
      fakeRepository([ROW]),
      youtube as unknown as YoutubeService,
    );

    const page = await service.list({ limit: 20, locale: 'fa' });

    expect(page).toEqual({ items: [ITEM], nextCursor: null, channel: null });
  });

  it('takes one extra row as the sign of a next page and names its id', async () => {
    const second = { ...ROW, id: '55555555-5555-4555-8555-555555555555' };
    const repository = fakeRepository([ROW, second]);
    const service = new PublicArchiveService(repository);

    const page = await service.list({ limit: 1, locale: 'fa' });

    expect(page.items.map((item) => item.id)).toEqual([ROW.id]);
    expect(page.nextCursor).toBe(ROW.id);
  });

  it('reads one row by id', async () => {
    const service = new PublicArchiveService(fakeRepository([ROW]));

    await expect(service.read(ROW.id)).resolves.toEqual(ITEM);
  });

  it('answers 404 for a malformed id and for a missing row alike', async () => {
    const service = new PublicArchiveService(fakeRepository([ROW]));

    await expect(service.read('not-a-uuid')).rejects.toThrow(NotFoundException);
    await expect(service.read('55555555-5555-4555-8555-555555555555')).rejects.toThrow(
      NotFoundException,
    );
  });
});
