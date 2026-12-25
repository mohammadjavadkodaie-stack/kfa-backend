import {
  BadRequestException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma, Role as PrismaRole } from '@prisma/client';
import { PinoLogger } from 'nestjs-pino';
import { ARCHIVE_REPOSITORY, type ArchiveVideoRepository } from '../archive/archive.repository';
import { ARCHIVE_AUDIT_ACTIONS } from '../archive/archive.service';
import {
  MAX_ARCHIVE_DESCRIPTION_LENGTH,
  MAX_ARCHIVE_TITLE_LENGTH,
  type ArchiveVideoInput,
} from '../archive/archive.dto';
import { AuditService } from '../audit/audit.service';
import type { PolicySubject } from '../auth/policy/access-policy';
import type { AccessPolicyContext } from '../auth/policy/access-policy.service';
import { PrismaService } from '../database/prisma.service';
import {
  YOUTUBE_CLIENT,
  YOUTUBE_WEB_ORIGIN,
  YoutubeChannelNotFoundError,
  type YoutubeClient,
  type YoutubeLiveState,
  type YoutubeUpload,
} from './youtube.client';
import type { YoutubeChannelTarget } from './youtube.dto';
import {
  YOUTUBE_CHANNEL_REPOSITORY,
  type YoutubeChannelRepository,
  type YoutubeChannelState,
} from './youtube-channel.repository';
import {
  YOUTUBE_ARCHIVE_SYNC_INTERVAL_MS,
  YOUTUBE_LIVE_FAILURE_CACHE_MS,
  YOUTUBE_LIVE_CACHE_MS,
} from './youtube-limits';

/**
 * The official YouTube channel (stage 29).
 *
 * The owner gave one thing - the channel's handle - and it wires two pages:
 *
 * - `/archive` fills itself from the channel's public feed: every upload that
 *   is not filed yet becomes an archive row, and the public archive refreshes
 *   itself in the background when the feed has not been read for half an hour;
 * - `/live` goes on air by itself: when the channel is live right now, the page
 *   shows the broadcast without the admin pressing the switch, and the manual
 *   switch keeps working exactly as before.
 *
 * Nothing here is a YouTube Data API call: the channel is read through the same
 * public pages a browser loads (see `youtube.client.ts`), so there is no key to
 * buy and no quota to run out of.
 */

/** The closed set of audit actions this feature writes. */
export const YOUTUBE_AUDIT_ACTIONS = {
  CHANNEL_UPDATED: 'youtube.channel_updated',
  ARCHIVE_SYNCED: 'youtube.archive_synced',
} as const;

/** The audit target of the channel row. */
const YOUTUBE_TARGET_TYPE = 'youtube_channel';
const YOUTUBE_TARGET_ID = 'youtube';

/** The audit target of an archive row the sync filed. */
const ARCHIVE_TARGET_TYPE = 'archive_video';

/**
 * The role recorded for a sync nobody pressed. Audit rows of the background
 * refresh carry no actor id - there is no session behind it - and this token
 * says where the write came from.
 */
export const YOUTUBE_SYNC_ROLE = 'system:youtube-sync';

/** What the panel reads: the connection and when it last pulled the feed. */
export interface AdminYoutubeState {
  readonly handle: string | null;
  readonly channelId: string | null;
  readonly channelUrl: string | null;
  readonly lastSyncedAt: Date | null;
  readonly updatedAt: Date | null;
}

/** What a public page may know about the channel: where it lives. */
export interface PublicYoutubeChannel {
  readonly url: string;
}

/** The channel as the live page needs it: where it lives and whether it is on air. */
export interface YoutubePublicLive {
  readonly channelId: string;
  readonly channelUrl: string;
  readonly live: boolean;
  readonly videoId: string | null;
}

/** What one sync did, for the panel's sentence afterwards. */
export interface YoutubeSyncResult {
  readonly scanned: number;
  readonly added: number;
  readonly skipped: number;
  readonly lastSyncedAt: Date;
}

/** Who a write is recorded against: a session, or the background refresh. */
interface Attribution {
  readonly actorId: string | null;
  readonly actorRole: string;
  /** The staff column of an imported archive row; the admin who connected. */
  readonly createdById: string;
  readonly requestId: string | null;
  readonly ip: string | null;
  readonly trigger: 'manual' | 'auto';
}

/** Control characters (newline included) and the two tag brackets. */
const NOT_PLAIN_TEXT = /[\u0000-\u001f\u007f<>]/g;

/**
 * One line of plain text at most `maxLength` characters long.
 *
 * A YouTube title or description is neither plain text nor short: it carries
 * emoji, newlines and links. The archive stores one trimmed line, counted in
 * code points like the database counts it, so an emoji is never cut in half.
 */
function plainLine(value: string, maxLength: number): string {
  const cleaned = value.replace(NOT_PLAIN_TEXT, ' ').replace(/\s+/gu, ' ').trim();

  return Array.from(cleaned).slice(0, maxLength).join('').trim();
}

/**
 * One upload as an archive row, or `null` when it has no usable title.
 *
 * The day of the bout is the day YouTube published the video, which is the
 * closest thing the feed knows; the admin can correct it in the panel.
 */
export function archiveInputFromUpload(upload: YoutubeUpload): ArchiveVideoInput | null {
  const title = plainLine(upload.title, MAX_ARCHIVE_TITLE_LENGTH);

  if (title === '') return null;

  const description =
    upload.description === null
      ? ''
      : plainLine(upload.description, MAX_ARCHIVE_DESCRIPTION_LENGTH);

  return {
    videoId: upload.videoId,
    title,
    description: description === '' ? null : description,
    eventDate: new Date(`${upload.publishedAt.toISOString().slice(0, 10)}T00:00:00.000Z`),
  };
}

@Injectable()
export class YoutubeService {
  /** The last answer to "is the channel live", per channel id. */
  private readonly liveCache = new Map<
    string,
    { readonly at: number; readonly ttl: number; readonly value: YoutubeLiveState }
  >();

  /** The background refresh in flight, so a crowd on the page costs one call. */
  private syncing: Promise<void> | null = null;

  constructor(
    @Inject(YOUTUBE_CHANNEL_REPOSITORY) private readonly channels: YoutubeChannelRepository,
    @Inject(YOUTUBE_CLIENT) private readonly client: YoutubeClient,
    @Inject(ARCHIVE_REPOSITORY) private readonly archive: ArchiveVideoRepository,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(YoutubeService.name);
  }

  /** The panel's view: the connection, its public address and the sync stamp. */
  async adminState(): Promise<AdminYoutubeState> {
    return this.toAdminState(await this.channels.read());
  }

  /**
   * Connects the channel: the pasted handle or link is resolved to the `UC…` id
   * YouTube itself reports, and only then stored. A handle that YouTube does
   * not know is the generic 400; a YouTube that does not answer is a 503, so
   * the panel can say "try again" instead of "wrong address".
   */
  async setChannel(
    target: YoutubeChannelTarget,
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<AdminYoutubeState> {
    let resolved;
    try {
      resolved = await this.client.resolveChannel(target);
    } catch (error) {
      if (error instanceof YoutubeChannelNotFoundError) throw new BadRequestException();

      this.logger.warn({ requestId: context.requestId }, 'youtube channel lookup failed');

      throw new ServiceUnavailableException();
    }

    const handle = resolved.handle ?? (target.kind === 'handle' ? target.handle : null);

    const saved = await this.prisma.$transaction(async (tx) => {
      const row = await this.channels.save(
        { handle, channelId: resolved.channelId, updatedById: actor.id },
        tx,
      );

      await this.record(
        YOUTUBE_AUDIT_ACTIONS.CHANNEL_UPDATED,
        { actorId: actor.id, actorRole: String(actor.role) },
        context,
        tx,
        { type: YOUTUBE_TARGET_TYPE, id: YOUTUBE_TARGET_ID },
        { handle, channelId: resolved.channelId },
      );

      return row;
    });

    return this.toAdminState(saved);
  }

  /** The admin's "bring in the new uploads": the same sync, recorded against them. */
  async syncNow(actor: PolicySubject, context: AccessPolicyContext): Promise<YoutubeSyncResult> {
    return this.runSync({
      actorId: actor.id,
      actorRole: String(actor.role),
      createdById: actor.id,
      requestId: context.requestId,
      ip: context.ip,
      trigger: 'manual',
    });
  }

  /**
   * The refresh the public archive asks for on every visit, without waiting on
   * it. It does nothing when no channel is connected, when the last sync is
   * younger than half an hour, or when one is already running - so a crowd on
   * the page costs one feed read, and a broken YouTube costs nobody a slow page.
   */
  syncInBackground(requestId: string | null): Promise<void> {
    if (this.syncing !== null) return this.syncing;

    const run = this.tryBackgroundSync(requestId).finally(() => {
      this.syncing = null;
    });

    this.syncing = run;

    return run;
  }

  /** Where the channel lives, for the public pages; `null` when not connected. */
  async publicChannel(): Promise<PublicYoutubeChannel | null> {
    const state = await this.channels.read();

    return state === null || state.channelId === null
      ? null
      : { url: channelUrl(state.handle, state.channelId) };
  }

  /**
   * The channel as the live page needs it: `null` when no channel is connected,
   * otherwise where it lives and whether it is on air right now. The live check
   * is cached for a minute and a failure reads as "not live", so the manual
   * switch keeps working when YouTube does not answer.
   */
  async publicLive(): Promise<YoutubePublicLive | null> {
    const state = await this.channels.read();

    if (state === null || state.channelId === null) return null;

    const live = await this.readLiveCached(state.channelId);

    return {
      channelId: state.channelId,
      channelUrl: channelUrl(state.handle, state.channelId),
      live: live.live,
      videoId: live.videoId,
    };
  }

  private async tryBackgroundSync(requestId: string | null): Promise<void> {
    try {
      const state = await this.channels.read();

      if (state === null || state.channelId === null) return;

      const last = state.lastSyncedAt;

      if (last !== null && Date.now() - last.getTime() < YOUTUBE_ARCHIVE_SYNC_INTERVAL_MS) return;

      const createdById = state.updatedById ?? (await this.ownerSeatId());

      if (createdById === null) return;

      await this.runSync({
        actorId: null,
        actorRole: YOUTUBE_SYNC_ROLE,
        createdById,
        requestId,
        ip: null,
        trigger: 'auto',
      });
    } catch {
      this.logger.warn({ requestId }, 'youtube archive sync failed');
    }
  }

  /**
   * Who a row the site filed on its own belongs to: the admin who connected the
   * channel, or - for a channel the migration seeded, where nobody pressed
   * anything - the owner seat. `null` when the site has no owner yet, in which
   * case the refresh waits for the panel.
   */
  private async ownerSeatId(): Promise<string | null> {
    const owner = await this.prisma.user.findFirst({
      where: { role: PrismaRole.OWNER },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });

    return owner?.id ?? null;
  }

  /**
   * The feed read and the filing of what is new.
   *
   * Every video is one transaction of its own: the archive row and its audit
   * row live or fall together, and a video that cannot be filed (a duplicate,
   * an empty title) does not take the rest of the batch down with it.
   */
  private async runSync(attribution: Attribution): Promise<YoutubeSyncResult> {
    const state = await this.channels.read();
    const channelId = state?.channelId ?? null;

    if (channelId === null) throw new BadRequestException();

    let uploads: YoutubeUpload[];
    try {
      uploads = await this.client.listUploads(channelId);
    } catch {
      this.logger.warn({ requestId: attribution.requestId }, 'youtube feed read failed');

      throw new ServiceUnavailableException();
    }

    let added = 0;
    let skipped = 0;

    for (const upload of uploads) {
      const input = archiveInputFromUpload(upload);

      if (input === null) {
        skipped += 1;
        continue;
      }

      const filed = await this.fileOne(input, attribution).catch((error: unknown) => {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          return false;
        }

        throw error;
      });

      if (filed) added += 1;
      else skipped += 1;
    }

    const syncedAt = new Date();

    await this.prisma.$transaction(async (tx) => {
      await this.channels.markSynced(syncedAt, tx);
      await this.record(
        YOUTUBE_AUDIT_ACTIONS.ARCHIVE_SYNCED,
        { actorId: attribution.actorId, actorRole: attribution.actorRole },
        { requestId: attribution.requestId, ip: attribution.ip },
        tx,
        { type: YOUTUBE_TARGET_TYPE, id: YOUTUBE_TARGET_ID },
        { trigger: attribution.trigger, scanned: uploads.length, added, skipped },
      );
    });

    return { scanned: uploads.length, added, skipped, lastSyncedAt: syncedAt };
  }

  /** Files one upload; `false` when the video is already in the archive. */
  private fileOne(input: ArchiveVideoInput, attribution: Attribution): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      if ((await this.archive.findByVideoId(input.videoId, tx)) !== null) return false;

      const row = await this.archive.create(
        {
          ...input,
          createdById: attribution.createdById,
          updatedById: attribution.createdById,
        },
        tx,
      );

      await this.record(
        ARCHIVE_AUDIT_ACTIONS.CREATED,
        { actorId: attribution.actorId, actorRole: attribution.actorRole },
        { requestId: attribution.requestId, ip: attribution.ip },
        tx,
        { type: ARCHIVE_TARGET_TYPE, id: row.id },
        { archiveId: row.id, videoId: row.videoId, source: 'youtube' },
      );

      return true;
    });
  }

  /** "Is the channel live", answered from the minute cache or from YouTube. */
  private async readLiveCached(channelId: string): Promise<YoutubeLiveState> {
    const cached = this.liveCache.get(channelId);
    const now = Date.now();

    if (cached !== undefined && now - cached.at < cached.ttl) return cached.value;

    let value: YoutubeLiveState;
    let ttl = YOUTUBE_LIVE_CACHE_MS;
    try {
      value = await this.client.readLive(channelId);
    } catch {
      this.logger.warn({}, 'youtube live check failed');

      // A failure is cached briefly: a crowd on `/live` must not turn a YouTube
      // outage into a request each, but a dropped connection must not hide a
      // broadcast for a full minute either.
      value = { live: false, videoId: null };
      ttl = YOUTUBE_LIVE_FAILURE_CACHE_MS;
    }

    this.liveCache.set(channelId, { at: now, ttl, value });

    return value;
  }

  private toAdminState(state: YoutubeChannelState | null): AdminYoutubeState {
    const channelId = state?.channelId ?? null;
    const handle = state?.handle ?? null;

    return {
      handle,
      channelId,
      channelUrl: channelId === null ? null : channelUrl(handle, channelId),
      lastSyncedAt: state?.lastSyncedAt ?? null,
      updatedAt: state?.updatedAt ?? null,
    };
  }

  /** One audit row, inside the caller's transaction. */
  private async record(
    action: string,
    actor: { readonly actorId: string | null; readonly actorRole: string },
    context: { readonly requestId: string | null; readonly ip: string | null },
    tx: Prisma.TransactionClient,
    target: { readonly type: string; readonly id: string },
    metadata: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.audit.record(
        {
          action,
          actorId: actor.actorId,
          actorRole: actor.actorRole,
          targetType: target.type,
          targetId: target.id,
          requestId: context.requestId,
          ip: context.ip,
          metadata,
        },
        tx,
      );
    } catch {
      this.logger.warn({ requestId: context.requestId, action }, 'youtube audit failed');

      throw new ServiceUnavailableException();
    }
  }
}

/** The public address of a channel: its handle when known, its id otherwise. */
function channelUrl(handle: string | null, channelId: string): string {
  return handle === null
    ? `${YOUTUBE_WEB_ORIGIN}/channel/${channelId}`
    : `${YOUTUBE_WEB_ORIGIN}/@${handle}`;
}
