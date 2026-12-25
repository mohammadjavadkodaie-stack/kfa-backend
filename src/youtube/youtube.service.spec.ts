import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditRecordInput, AuditService } from '../audit/audit.service';
import type { PolicySubject } from '../auth/policy/access-policy';
import { Role } from '../auth/roles';
import type { PrismaService } from '../database/prisma.service';
import type {
  ArchiveVideoRepository,
  ArchiveVideoRow,
  NewArchiveVideo,
} from '../archive/archive.repository';
import {
  YoutubeChannelNotFoundError,
  type YoutubeClient,
  type YoutubeLiveState,
  type YoutubeUpload,
} from './youtube.client';
import type {
  YoutubeChannelRepository,
  YoutubeChannelSave,
  YoutubeChannelState,
} from './youtube-channel.repository';
import { YOUTUBE_SYNC_ROLE, YoutubeService, archiveInputFromUpload } from './youtube.service';

const ACTOR: PolicySubject = { id: '11111111-1111-4111-8111-111111111111', role: Role.ADMIN };
const CONTEXT = { requestId: 'req-youtube', ip: '203.0.113.9' };
const CHANNEL_ID = 'UCLLxN3B9zZoYy2d0KcNpARg';
const CHANNEL_URL = 'https://www.youtube.com/@KFAFightArena';
const VIDEO_ID = '2KMTK0mmqx4';
const SECOND_VIDEO_ID = 'aaaaaaaaaaa';

const EMPTY_ROW: YoutubeChannelState = {
  handle: null,
  channelId: null,
  updatedById: null,
  lastSyncedAt: null,
  updatedAt: null,
};

const CONNECTED_ROW: YoutubeChannelState = {
  handle: 'KFAFightArena',
  channelId: CHANNEL_ID,
  updatedById: ACTOR.id,
  lastSyncedAt: null,
  updatedAt: new Date('2026-12-20T10:00:00.000Z'),
};

const UPLOAD: YoutubeUpload = {
  videoId: VIDEO_ID,
  title: 'Şampiyonlar Gecesi — KFA Night',
  description: 'KFA Fight Arena\nresmi duyuru',
  publishedAt: new Date('2026-12-20T03:28:36.000Z'),
};

const SECOND_UPLOAD: YoutubeUpload = {
  videoId: SECOND_VIDEO_ID,
  title: 'Final: KFA Championship 2026',
  description: null,
  publishedAt: new Date('2026-12-18T10:00:00.000Z'),
};

class FakeChannelRepository implements YoutubeChannelRepository {
  state: YoutubeChannelState | null = EMPTY_ROW;

  readonly saves: YoutubeChannelSave[] = [];

  readonly syncedAt: Date[] = [];

  async read(): Promise<YoutubeChannelState | null> {
    return this.state;
  }

  async save(input: YoutubeChannelSave): Promise<YoutubeChannelState> {
    this.saves.push(input);
    this.state = {
      ...(this.state ?? EMPTY_ROW),
      handle: input.handle,
      channelId: input.channelId,
      updatedById: input.updatedById,
      updatedAt: new Date('2026-12-25T10:00:00.000Z'),
    };

    return this.state;
  }

  async markSynced(at: Date): Promise<void> {
    this.syncedAt.push(at);
    this.state = { ...(this.state ?? EMPTY_ROW), lastSyncedAt: at };
  }
}

class FakeArchive implements ArchiveVideoRepository {
  readonly rows: ArchiveVideoRow[] = [];

  private nextId = 0;

  list(): Promise<ArchiveVideoRow[]> {
    return Promise.resolve(this.rows);
  }

  findById(archiveId: string): Promise<ArchiveVideoRow | null> {
    return Promise.resolve(this.rows.find((row) => row.id === archiveId) ?? null);
  }

  findByVideoId(videoId: string): Promise<ArchiveVideoRow | null> {
    return Promise.resolve(this.rows.find((row) => row.videoId === videoId) ?? null);
  }

  create(input: NewArchiveVideo): Promise<ArchiveVideoRow> {
    const now = new Date(Date.UTC(2026, 11, 25, 0, 0, this.nextId));
    const row: ArchiveVideoRow = {
      id: `44444444-4444-4444-8444-${String(this.nextId).padStart(12, '0')}`,
      createdAt: now,
      updatedAt: now,
      ...input,
    };

    this.nextId += 1;
    this.rows.push(row);

    return Promise.resolve(row);
  }

  update(): Promise<number> {
    return Promise.resolve(0);
  }

  delete(): Promise<number> {
    return Promise.resolve(0);
  }
}

const TX = { marker: 'tx' };

function build(
  options: {
    row?: YoutubeChannelState | null;
    resolve?: () => Promise<{ readonly channelId: string; readonly handle: string | null }>;
    uploads?: YoutubeUpload[];
    uploadsFail?: boolean;
    live?: YoutubeLiveState;
    liveFail?: boolean;
    auditFails?: boolean;
    /** The owner seat the background refresh falls back to; `null` for none. */
    ownerId?: string | null;
  } = {},
) {
  const channels = new FakeChannelRepository();
  channels.state = options.row === undefined ? CONNECTED_ROW : options.row;

  const archive = new FakeArchive();
  const resolveChannel =
    options.resolve ??
    jest.fn(async () => ({ channelId: CHANNEL_ID, handle: 'KFAFightArena' as string | null }));
  const listUploads = options.uploadsFail
    ? jest.fn().mockRejectedValue(new Error('youtube is down'))
    : jest.fn().mockResolvedValue(options.uploads ?? [UPLOAD]);
  const readLive = options.liveFail
    ? jest.fn().mockRejectedValue(new Error('youtube is down'))
    : jest.fn().mockResolvedValue(options.live ?? { live: false, videoId: null });
  const client: YoutubeClient = { resolveChannel, listUploads, readLive };

  const record = options.auditFails
    ? jest.fn().mockRejectedValue(new Error('audit store is down'))
    : jest.fn().mockResolvedValue({});
  const findOwner = jest
    .fn()
    .mockResolvedValue(
      options.ownerId === undefined || options.ownerId === null ? null : { id: options.ownerId },
    );
  const transaction = jest.fn(async (run: (tx: unknown) => Promise<unknown>) => run(TX));
  const warn = jest.fn();
  const service = new YoutubeService(
    channels,
    client,
    archive,
    { record } as unknown as AuditService,
    {
      $transaction: transaction,
      user: { findFirst: findOwner },
    } as unknown as PrismaService,
    { setContext: jest.fn(), warn } as unknown as PinoLogger,
  );
  return {
    service,
    channels,
    archive,
    client,
    resolveChannel,
    listUploads,
    readLive,
    record,
    warn,
    findOwner,
  };
  return {
    service,
    channels,
    archive,
    client,
    resolveChannel,
    listUploads,
    readLive,
    record,
    warn,
  };
}

function actions(record: jest.Mock): string[] {
  return (record.mock.calls as [AuditRecordInput][]).map(([input]) => input.action);
}

describe('archiveInputFromUpload', () => {
  it('keeps one plain line and the day YouTube published it', () => {
    expect(archiveInputFromUpload(UPLOAD)).toEqual({
      videoId: VIDEO_ID,
      title: 'Şampiyonlar Gecesi — KFA Night',
      description: 'KFA Fight Arena resmi duyuru',
      eventDate: new Date('2026-12-20T00:00:00.000Z'),
    });
  });

  it('drops the brackets and control characters an archive row may not carry', () => {
    const input = archiveInputFromUpload({
      ...UPLOAD,
      title: '  <b>Final</b>\t night  ',
      description: 'one\u0000two <three>\r\nfour',
    });

    expect(input?.title).toBe('b Final /b night');
    expect(input?.description).toBe('one two three four');
  });

  it('cuts to the column widths by character, never through an emoji', () => {
    const input = archiveInputFromUpload({
      ...UPLOAD,
      title: '🥊'.repeat(200),
      description: 'x'.repeat(5_000),
    });

    expect(Array.from(input?.title ?? '')).toHaveLength(160);
    expect(input?.title).toBe('🥊'.repeat(160));
    expect(input?.description).toHaveLength(2_000);
  });

  it('answers null for an upload without a usable title', () => {
    expect(archiveInputFromUpload({ ...UPLOAD, title: ' \n ' })).toBeNull();
  });
});

describe('YoutubeService', () => {
  describe('adminState', () => {
    it('is empty before a channel is connected', async () => {
      const x = build({ row: EMPTY_ROW });

      await expect(x.service.adminState()).resolves.toEqual({
        handle: null,
        channelId: null,
        channelUrl: null,
        lastSyncedAt: null,
        updatedAt: null,
      });
    });

    it('names the channel by its handle when there is one', async () => {
      const x = build();

      await expect(x.service.adminState()).resolves.toMatchObject({
        handle: 'KFAFightArena',
        channelId: CHANNEL_ID,
        channelUrl: CHANNEL_URL,
      });
    });

    it('falls back to the channel address when only the id is known', async () => {
      const x = build({ row: { ...CONNECTED_ROW, handle: null } });

      await expect(x.service.adminState()).resolves.toMatchObject({
        channelUrl: `https://www.youtube.com/channel/${CHANNEL_ID}`,
      });
    });
  });

  describe('setChannel', () => {
    it('resolves the pasted handle, stores the id and records who did it', async () => {
      const x = build({ row: EMPTY_ROW });

      await expect(
        x.service.setChannel({ kind: 'handle', handle: 'KFAFightArena' }, ACTOR, CONTEXT),
      ).resolves.toEqual({
        handle: 'KFAFightArena',
        channelId: CHANNEL_ID,
        channelUrl: CHANNEL_URL,
        lastSyncedAt: null,
        updatedAt: new Date('2026-12-25T10:00:00.000Z'),
      });
      expect(x.channels.saves).toEqual([
        { handle: 'KFAFightArena', channelId: CHANNEL_ID, updatedById: ACTOR.id },
      ]);
      expect(x.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'youtube.channel_updated',
          actorId: ACTOR.id,
          actorRole: 'ADMIN',
          targetType: 'youtube_channel',
          metadata: { handle: 'KFAFightArena', channelId: CHANNEL_ID },
        }),
        TX,
      );
    });

    it('keeps the canonical handle the page reports over the typed one', async () => {
      const x = build({
        row: EMPTY_ROW,
        resolve: jest.fn(async () => ({ channelId: CHANNEL_ID, handle: 'kfafightarena' })),
      });

      await x.service.setChannel({ kind: 'handle', handle: 'KFAFightArenaFan' }, ACTOR, CONTEXT);

      expect(x.channels.saves[0]?.handle).toBe('kfafightarena');
    });

    it('stores a channel id without a handle when the page carries none', async () => {
      const x = build({
        row: EMPTY_ROW,
        resolve: jest.fn(async () => ({ channelId: CHANNEL_ID, handle: null })),
      });

      const state = await x.service.setChannel(
        { kind: 'id', channelId: CHANNEL_ID },
        ACTOR,
        CONTEXT,
      );

      expect(x.channels.saves).toEqual([
        { handle: null, channelId: CHANNEL_ID, updatedById: ACTOR.id },
      ]);
      expect(state.channelUrl).toBe(`https://www.youtube.com/channel/${CHANNEL_ID}`);
    });

    it('answers 400 for a handle YouTube does not know and stores nothing', async () => {
      const x = build({
        row: EMPTY_ROW,
        resolve: jest.fn().mockRejectedValue(new YoutubeChannelNotFoundError()),
      });

      await expect(
        x.service.setChannel({ kind: 'handle', handle: 'no-such-channel' }, ACTOR, CONTEXT),
      ).rejects.toThrow(BadRequestException);
      expect(x.channels.saves).toEqual([]);
    });

    it('answers 503 when YouTube cannot be reached', async () => {
      const x = build({
        row: EMPTY_ROW,
        resolve: jest.fn().mockRejectedValue(new Error('getaddrinfo EAI_AGAIN')),
      });

      await expect(
        x.service.setChannel({ kind: 'handle', handle: 'KFAFightArena' }, ACTOR, CONTEXT),
      ).rejects.toThrow(ServiceUnavailableException);
      expect(x.warn).toHaveBeenCalled();
    });

    it('answers 503 when the audit row cannot be written', async () => {
      const x = build({ row: EMPTY_ROW, auditFails: true });

      await expect(
        x.service.setChannel({ kind: 'handle', handle: 'KFAFightArena' }, ACTOR, CONTEXT),
      ).rejects.toThrow(ServiceUnavailableException);
    });
  });

  describe('syncNow', () => {
    it('files the new uploads, skips what is already there and stamps the sync', async () => {
      const x = build({ uploads: [UPLOAD, SECOND_UPLOAD] });
      await x.archive.create({
        videoId: SECOND_VIDEO_ID,
        title: 'Already filed',
        description: null,
        eventDate: new Date('2026-12-18T00:00:00.000Z'),
        createdById: ACTOR.id,
        updatedById: ACTOR.id,
      });

      const result = await x.service.syncNow(ACTOR, CONTEXT);

      expect(result).toMatchObject({ scanned: 2, added: 1, skipped: 1 });
      expect(x.archive.rows.map((row) => row.videoId)).toEqual([SECOND_VIDEO_ID, VIDEO_ID]);
      expect(x.archive.rows.at(-1)).toMatchObject({
        title: UPLOAD.title,
        description: 'KFA Fight Arena resmi duyuru',
        createdById: ACTOR.id,
        updatedById: ACTOR.id,
      });
      expect(actions(x.record)).toEqual(['archive.created', 'youtube.archive_synced']);
      expect(x.record).toHaveBeenLastCalledWith(
        expect.objectContaining({
          action: 'youtube.archive_synced',
          actorId: ACTOR.id,
          actorRole: 'ADMIN',
          metadata: { trigger: 'manual', scanned: 2, added: 1, skipped: 1 },
        }),
        TX,
      );
      expect(x.channels.syncedAt).toEqual([result.lastSyncedAt]);
    });

    it('files each video against the archive row it created', async () => {
      const x = build({ uploads: [UPLOAD] });

      await x.service.syncNow(ACTOR, CONTEXT);

      expect(x.record).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          action: 'archive.created',
          targetType: 'archive_video',
          targetId: x.archive.rows[0]?.id,
          metadata: {
            archiveId: x.archive.rows[0]?.id,
            videoId: VIDEO_ID,
            source: 'youtube',
          },
        }),
        TX,
      );
    });

    it('counts an upload without a usable title as skipped', async () => {
      const x = build({ uploads: [{ ...UPLOAD, title: '   ' }] });

      await expect(x.service.syncNow(ACTOR, CONTEXT)).resolves.toMatchObject({
        scanned: 1,
        added: 0,
        skipped: 1,
      });
      expect(x.archive.rows).toEqual([]);
    });

    it('refuses when no channel is connected', async () => {
      const x = build({ row: EMPTY_ROW });

      await expect(x.service.syncNow(ACTOR, CONTEXT)).rejects.toThrow(BadRequestException);
      expect(x.listUploads).not.toHaveBeenCalled();
    });

    it('answers 503 when the feed cannot be read and leaves the stamp alone', async () => {
      const x = build({ uploadsFail: true });

      await expect(x.service.syncNow(ACTOR, CONTEXT)).rejects.toThrow(ServiceUnavailableException);
      expect(x.channels.syncedAt).toEqual([]);
      expect(x.archive.rows).toEqual([]);
    });
  });

  describe('syncInBackground', () => {
    it('does nothing when no channel is connected', async () => {
      const x = build({ row: EMPTY_ROW });

      await x.service.syncInBackground('req-1');

      expect(x.listUploads).not.toHaveBeenCalled();
    });

    it('does nothing while the last sync is younger than half an hour', async () => {
      const x = build({ row: { ...CONNECTED_ROW, lastSyncedAt: new Date(Date.now() - 60_000) } });

      await x.service.syncInBackground('req-1');

      expect(x.listUploads).not.toHaveBeenCalled();
    });

    it('refreshes a stale archive as the background job, credited to the admin who connected', async () => {
      const x = build({
        row: { ...CONNECTED_ROW, lastSyncedAt: new Date(Date.now() - 31 * 60_000) },
      });

      await x.service.syncInBackground('req-1');
      expect(x.findOwner).not.toHaveBeenCalled();

      expect(x.archive.rows.map((row) => row.videoId)).toEqual([VIDEO_ID]);
      expect(x.archive.rows[0]?.createdById).toBe(ACTOR.id);
      expect(x.record).toHaveBeenLastCalledWith(
        expect.objectContaining({
          action: 'youtube.archive_synced',
          actorId: null,
          actorRole: YOUTUBE_SYNC_ROLE,
          metadata: { trigger: 'auto', scanned: 1, added: 1, skipped: 0 },
        }),
        TX,
      );
    });

    it('credits the owner seat for a channel the migration seeded', async () => {
      const OWNER_ID = '22222222-2222-4222-8222-222222222222';
      const x = build({
        row: {
          ...CONNECTED_ROW,
          updatedById: null,
          lastSyncedAt: new Date(Date.now() - 31 * 60_000),
        },
        ownerId: OWNER_ID,
      });

      await x.service.syncInBackground('req-1');

      expect(x.archive.rows[0]?.createdById).toBe(OWNER_ID);
      expect(x.record).toHaveBeenLastCalledWith(
        expect.objectContaining({ actorId: null, actorRole: YOUTUBE_SYNC_ROLE }),
        TX,
      );
    });

    it('waits for the panel when the site has neither a connector nor an owner', async () => {
      const x = build({
        row: {
          ...CONNECTED_ROW,
          updatedById: null,
          lastSyncedAt: new Date(Date.now() - 31 * 60_000),
        },
        ownerId: null,
      });

      await x.service.syncInBackground('req-1');

      expect(x.listUploads).not.toHaveBeenCalled();
      expect(x.archive.rows).toEqual([]);
    });

    it('runs once for two visits that arrive together', async () => {
      const x = build({
        row: { ...CONNECTED_ROW, lastSyncedAt: new Date(Date.now() - 31 * 60_000) },
      });

      await Promise.all([x.service.syncInBackground('req-1'), x.service.syncInBackground('req-2')]);

      expect(x.listUploads).toHaveBeenCalledTimes(1);
    });

    it('swallows a failed refresh so the page it rides on is never slowed by it', async () => {
      const x = build({
        row: { ...CONNECTED_ROW, lastSyncedAt: new Date(Date.now() - 31 * 60_000) },
        uploadsFail: true,
      });

      await expect(x.service.syncInBackground('req-1')).resolves.toBeUndefined();
      expect(x.warn).toHaveBeenCalled();
    });
  });

  describe('publicLive', () => {
    it('is null before a channel is connected', async () => {
      const x = build({ row: EMPTY_ROW });

      await expect(x.service.publicLive()).resolves.toBeNull();
      expect(x.readLive).not.toHaveBeenCalled();
    });

    it('names the channel and says it is off when it is not on air', async () => {
      const x = build();

      await expect(x.service.publicLive()).resolves.toEqual({
        channelId: CHANNEL_ID,
        channelUrl: CHANNEL_URL,
        live: false,
        videoId: null,
      });
    });

    it('reports the stream that is on air', async () => {
      const x = build({ live: { live: true, videoId: VIDEO_ID } });

      await expect(x.service.publicLive()).resolves.toEqual({
        channelId: CHANNEL_ID,
        channelUrl: CHANNEL_URL,
        live: true,
        videoId: VIDEO_ID,
      });
    });

    it('asks YouTube once a minute, not once a visit', async () => {
      const x = build({ live: { live: true, videoId: VIDEO_ID } });

      await x.service.publicLive();
      await x.service.publicLive();

      expect(x.readLive).toHaveBeenCalledTimes(1);
    });

    it('reads a failed check as "not live" and keeps the manual switch usable', async () => {
      const x = build({ liveFail: true });

      await expect(x.service.publicLive()).resolves.toEqual({
        channelId: CHANNEL_ID,
        channelUrl: CHANNEL_URL,
        live: false,
        videoId: null,
      });
      expect(x.warn).toHaveBeenCalled();
    });
  });

  describe('publicChannel', () => {
    it('is null before a channel is connected and a link afterwards', async () => {
      await expect(build({ row: EMPTY_ROW }).service.publicChannel()).resolves.toBeNull();
      await expect(build().service.publicChannel()).resolves.toEqual({ url: CHANNEL_URL });
    });
  });
});
