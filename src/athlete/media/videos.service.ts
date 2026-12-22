import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PinoLogger } from 'nestjs-pino';
import { AuditService } from '../../audit/audit.service';
import type { AccessPolicyContext } from '../../auth/policy/access-policy.service';
import type { PolicySubject } from '../../auth/policy/access-policy';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { PrismaService } from '../../database/prisma.service';
import { DocumentCryptoService } from '../../documents/document-crypto.service';
import {
  DOCUMENT_STORAGE,
  createObjectKey,
  type DocumentStorage,
} from '../../documents/document-storage';
import { VIRUS_SCANNER } from '../../documents/documents.module';
import type { VirusScanner } from '../../documents/ingest/virus-scanner';
import { ContentRulesService } from './content-rules';
import {
  MAX_VIDEOS_PER_PROFILE,
  MEDIA_PAGE_SIZE,
  VIDEO_PLAYBACK_TTL_SECONDS,
  type VideoContentType,
} from './media.constants';
import { VIDEO_PROCESSOR, type VideoProcessor } from './ffmpeg/video-processor';
import { VideoProcessingError } from './ffmpeg/video-processor';
import {
  issueVideoPlaybackToken,
  parseRange,
  verifyVideoPlaybackToken,
  type VideoAsset,
} from './video-playback-token';
import {
  VIDEO_REPOSITORY,
  type CommentRow,
  type VideoRepository,
  type VideoRow,
} from './video.repository';
import type { ReportReason } from './video.dto';

/** The closed set of audit actions this feature writes. */
export const VIDEO_AUDIT_ACTIONS = {
  UPLOADED: 'athlete.video.uploaded',
  DELETED: 'athlete.video.deleted',
  APPROVED: 'athlete.video.approved',
  REJECTED: 'athlete.video.rejected',
  REMOVED: 'athlete.video.removed',
} as const;

const AUDIT_TARGET_TYPE = 'athlete_video';

export interface VideoView {
  readonly id: string;
  readonly caption: string | null;
  readonly status: VideoRow['status'];
  readonly durationSeconds: number;
  readonly width: number;
  readonly height: number;
  readonly sizeBytes: number;
  readonly createdAt: string;
  readonly reviewedAt: string | null;
  /** Present only on a rejected clip, so the athlete knows what to fix. */
  readonly rejectionReason: string | null;
  readonly viewCount: number;
  readonly likeCount: number;
  readonly commentCount: number;
}

export interface PublicVideoView {
  readonly id: string;
  readonly caption: string | null;
  readonly durationSeconds: number;
  readonly width: number;
  readonly height: number;
  readonly createdAt: string;
  readonly viewCount: number;
  readonly likeCount: number;
  readonly commentCount: number;
}

export interface CommentView {
  readonly id: string;
  /** `athlete` for the profile's own account, `member` for everybody else. */
  readonly author: 'athlete' | 'member';
  readonly body: string;
  readonly createdAt: string;
}

export interface PlaybackLinks {
  readonly videoPath: string;
  readonly posterPath: string;
  readonly expiresInSeconds: number;
}

export interface StreamedAsset {
  readonly bytes: Buffer;
  readonly contentType: string;
  readonly totalBytes: number;
  /** Set only when the request was a `Range` request. */
  readonly range: { readonly start: number; readonly end: number } | null;
}

export interface VideoReviewItem extends VideoView {
  readonly athleteProfileId: string;
  readonly reportCount: number;
}

/**
 * Video clips: upload, moderation, playback and the people around them.
 *
 * The order of an upload is the contract, and it is the photo pipeline's order
 * with one extra step in the middle:
 *
 *   1. the rules the uploader accepted, then the profile, then the quota;
 *   2. the container is decided from the bytes, never from the file name;
 *   3. ffmpeg probes and re-encodes in a capped child process, and refuses a clip
 *      that is longer than three minutes or larger than the cap;
 *   4. the original is encrypted and kept as evidence; the re-encoded copy and
 *      its poster are stored as public objects, useless without a signed link;
 *   5. one transaction writes the row (always PENDING) and the audit entry; a
 *      failure there removes all three blobs again.
 *
 * Nothing is public before a reviewer approves it: `findPublic` names the status
 * itself, and the playback route re-reads the row on every request.
 */
@Injectable()
export class VideosService {
  private readonly secret: string | undefined;

  constructor(
    @Inject(VIDEO_REPOSITORY) private readonly videos: VideoRepository,
    @Inject(VIDEO_PROCESSOR) private readonly processor: VideoProcessor,
    private readonly rules: ContentRulesService,
    private readonly crypto: DocumentCryptoService,
    @Inject(DOCUMENT_STORAGE) private readonly storage: DocumentStorage,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(ENV) env: Pick<Env, 'DOCUMENT_VIEW_TOKEN_SECRET'>,
    @Inject(VIRUS_SCANNER) private readonly scanner: VirusScanner,
    private readonly logger: PinoLogger,
  ) {
    this.secret = env.DOCUMENT_VIEW_TOKEN_SECRET;
  }

  // ------------------------------------------------------------------ athlete

  async upload(
    actor: PolicySubject,
    input: {
      readonly bytes: Buffer;
      readonly contentType: VideoContentType;
      readonly caption: string | null;
    },
    context: AccessPolicyContext,
  ): Promise<VideoView> {
    await this.rules.requireAccepted(actor.id);

    const athleteProfileId = await this.requireProfileId(actor);
    const active = await this.videos.countActive(athleteProfileId);

    if (active >= MAX_VIDEOS_PER_PROFILE) throw new UnprocessableEntityException();

    if (!looksLikeVideo(input.bytes, input.contentType)) {
      this.logger.warn(
        { action: VIDEO_AUDIT_ACTIONS.UPLOADED, stage: 'type' },
        'video type refused',
      );

      throw new UnprocessableEntityException();
    }

    // 3b. Nothing untrusted reaches ffmpeg unscanned. A deployment without a
    //     scanner refuses every upload here, which is the documented closed gate.
    await this.scan(input.bytes);

    const processed = await this.processor.process(input);

    const objectKey = createObjectKey();
    const publicKey = createObjectKey();
    const posterKey = createObjectKey();
    const sealed = await this.seal(input.bytes, objectKey);

    await this.store(objectKey, sealed.ciphertext, 'original');
    await this.store(publicKey, processed.publicBytes, 'public');
    await this.store(posterKey, processed.posterBytes, 'poster');

    try {
      const saved = await this.prisma.$transaction(
        async (tx) => {
          const row = await this.videos.insert(
            {
              athleteProfileId,
              caption: input.caption,
              durationSeconds: processed.durationSeconds,
              width: processed.width,
              height: processed.height,
              contentType: input.contentType,
              sizeBytes: input.bytes.length,
              sha256: sha256(input.bytes),
              objectKey,
              keyId: sealed.keyId,
              wrappedDek: sealed.wrappedDek,
              iv: sealed.iv,
              authTag: sealed.authTag,
              publicKey,
              publicSizeBytes: processed.publicBytes.length,
              posterKey,
            },
            tx,
          );

          await this.audit.record(
            {
              action: VIDEO_AUDIT_ACTIONS.UPLOADED,
              actorId: actor.id,
              actorRole: String(actor.role),
              requestId: context.requestId,
              ip: context.ip,
              targetType: AUDIT_TARGET_TYPE,
              targetId: row.id,
              metadata: {
                videoId: row.id,
                status: row.status,
                contentType: row.contentType,
                durationSeconds: row.durationSeconds,
                sizeBytes: row.sizeBytes,
                hasCaption: row.caption !== null,
              },
            },
            tx,
          );

          return row;
        },
        { maxWait: 5_000, timeout: 10_000 },
      );

      return this.toView(saved);
    } catch {
      await this.discard([objectKey, publicKey, posterKey]);
      this.logger.warn(
        { action: VIDEO_AUDIT_ACTIONS.UPLOADED, stage: 'persist' },
        'video rolled back',
      );

      throw new ServiceUnavailableException();
    }
  }

  async listMine(actor: PolicySubject): Promise<{ videos: VideoView[] }> {
    const athleteProfileId = await this.requireProfileId(actor);
    const rows = await this.videos.listForProfile(athleteProfileId);

    return { videos: await Promise.all(rows.map((row) => this.toViewWithCounts(row))) };
  }

  /** The athlete withdraws a clip: the row is stamped, the evidence stays. */
  async deleteOwn(
    actor: PolicySubject,
    videoId: string,
    context: AccessPolicyContext,
  ): Promise<void> {
    const row = await this.videos.findForOwner(videoId, actor.id);

    if (row === null) throw new NotFoundException();

    const deleted = await this.videos.markDeleted(videoId, actor.id, new Date());

    if (!deleted) throw new NotFoundException();

    // The public copy is gone the moment the row is: the signed link stops
    // working because `findPublic` no longer finds the clip.
    await this.discard([row.publicKey, row.posterKey].filter((key): key is string => key !== null));

    await this.record(VIDEO_AUDIT_ACTIONS.DELETED, actor, videoId, context);
  }

  /** A link the owner may use on their own clip, whatever its status. */
  async ownerLinks(actor: PolicySubject, videoId: string): Promise<PlaybackLinks> {
    const row = await this.videos.findForOwner(videoId, actor.id);

    if (row === null) throw new NotFoundException();

    return this.links(row);
  }

  // ------------------------------------------------------------------- public

  async listPublic(
    athleteProfileId: string,
    cursor?: string,
  ): Promise<{ videos: PublicVideoView[]; nextCursor: string | null }> {
    const rows = await this.videos.listApproved(athleteProfileId, {
      limit: MEDIA_PAGE_SIZE,
      ...(cursor === undefined ? {} : { cursor }),
    });
    const shown = rows.slice(0, MEDIA_PAGE_SIZE);
    const last = shown[shown.length - 1];
    const views = await Promise.all(
      shown.map(async (row) => ({
        id: row.id,
        caption: row.caption,
        durationSeconds: row.durationSeconds,
        width: row.width,
        height: row.height,
        createdAt: row.createdAt.toISOString(),
        viewCount: row.viewCount,
        likeCount: await this.videos.countLikes(row.id),
        commentCount: await this.videos.countComments(row.id),
      })),
    );

    return {
      videos: views,
      nextCursor: rows.length > shown.length && last !== undefined ? last.id : null,
    };
  }

  /** A short-lived link pair for one approved clip. A pending clip has none. */
  async publicLinks(videoId: string): Promise<PlaybackLinks> {
    const row = await this.videos.findPublic(videoId);

    // Pending, rejected, removed and missing are one answer.
    if (row === null) throw new NotFoundException();

    return this.links(row);
  }

  /** One unique view per viewer key; a repeat answers the same count. */
  async recordView(videoId: string, viewerKey: string): Promise<{ viewCount: number }> {
    const row = await this.videos.findPublic(videoId);

    if (row === null) throw new NotFoundException();

    return { viewCount: await this.videos.addView(videoId, viewerKey) };
  }

  /**
   * Streams one asset behind a signed link, honouring a single `Range` header so
   * the player can start before the whole file arrives and can seek.
   */
  async stream(token: unknown, rangeHeader: string | undefined): Promise<StreamedAsset> {
    const secret = this.requireSecret();
    const claims = verifyVideoPlaybackToken({ secret, token, nowMs: Date.now() });

    if (claims === null) throw new NotFoundException();

    const row = await this.videos.findById(claims.videoId);

    if (row === null || row.deletedAt !== null) throw new NotFoundException();

    if (claims.asset === 'poster') return this.asset(row.posterKey, 'image/jpeg', rangeHeader);

    // A playback token is issued only for an approved clip or by its owner; the
    // row is re-read here, so a takedown applies to the very next request.
    if (!claims.owner && row.status !== 'APPROVED') throw new NotFoundException();

    return this.asset(row.publicKey, 'video/mp4', rangeHeader);
  }

  // ------------------------------------------------------------------- social

  async like(actor: PolicySubject, videoId: string): Promise<{ liked: boolean; count: number }> {
    await this.requirePublicVideo(videoId);
    await this.videos.addLike(videoId, actor.id);

    return { liked: true, count: await this.videos.countLikes(videoId) };
  }

  async unlike(actor: PolicySubject, videoId: string): Promise<{ liked: boolean; count: number }> {
    await this.requirePublicVideo(videoId);
    await this.videos.removeLike(videoId, actor.id);

    return { liked: false, count: await this.videos.countLikes(videoId) };
  }

  async likeState(
    actor: PolicySubject | null,
    videoId: string,
  ): Promise<{ liked: boolean; count: number }> {
    await this.requirePublicVideo(videoId);

    return {
      liked: actor === null ? false : await this.videos.likesBy(videoId, actor.id),
      count: await this.videos.countLikes(videoId),
    };
  }

  async comment(actor: PolicySubject, videoId: string, body: string): Promise<CommentView> {
    const row = await this.requirePublicVideo(videoId);
    const saved = await this.videos.addComment({ videoId, authorUserId: actor.id, body });

    return toCommentView(saved, row.ownerUserId);
  }

  async listComments(
    videoId: string,
    cursor?: string,
  ): Promise<{ comments: CommentView[]; count: number; nextCursor: string | null }> {
    const row = await this.requirePublicVideo(videoId);
    const rows = await this.videos.listComments(videoId, {
      limit: MEDIA_PAGE_SIZE,
      ...(cursor === undefined ? {} : { cursor }),
    });
    const shown = rows.slice(0, MEDIA_PAGE_SIZE);
    const last = shown[shown.length - 1];

    return {
      comments: shown.map((comment) => toCommentView(comment, row.ownerUserId)),
      count: await this.videos.countComments(videoId),
      nextCursor: rows.length > shown.length && last !== undefined ? last.id : null,
    };
  }

  /** Only the author withdraws a comment; anybody else gets a plain 404. */
  async deleteComment(actor: PolicySubject, videoId: string, commentId: string): Promise<void> {
    const deleted = await this.videos.deleteOwnComment(commentId, videoId, actor.id);

    if (!deleted) throw new NotFoundException();
  }

  async report(
    actor: PolicySubject,
    videoId: string,
    reason: ReportReason,
    note: string | null,
  ): Promise<{ status: 'recorded' | 'already' }> {
    const outcome = await this.videos.addReport({
      videoId,
      reporterUserId: actor.id,
      reason,
      note,
    });

    if (outcome === 'missing') throw new NotFoundException();

    return { status: outcome === 'created' ? 'recorded' : 'already' };
  }

  // --------------------------------------------------------------- moderation

  async queue(cursor?: string): Promise<{ items: VideoReviewItem[]; nextCursor: string | null }> {
    const rows = await this.videos.listPending({
      limit: MEDIA_PAGE_SIZE,
      ...(cursor === undefined ? {} : { cursor }),
    });
    const shown = rows.slice(0, MEDIA_PAGE_SIZE);
    const last = shown[shown.length - 1];
    const items = await Promise.all(
      shown.map(async (row) => ({
        ...(await this.toViewWithCounts(row)),
        athleteProfileId: row.athleteProfileId,
        reportCount: await this.videos.countReports(row.id),
      })),
    );

    return {
      items,
      nextCursor: rows.length > shown.length && last !== undefined ? last.id : null,
    };
  }

  async reported(): Promise<{ items: VideoReviewItem[] }> {
    const grouped = await this.videos.listReported({ limit: MEDIA_PAGE_SIZE });
    const items: VideoReviewItem[] = [];

    for (const row of grouped) {
      const video = await this.videos.findById(row.videoId);

      if (video === null || video.deletedAt !== null) continue;

      items.push({
        ...(await this.toViewWithCounts(video)),
        athleteProfileId: video.athleteProfileId,
        reportCount: row.reports,
      });
    }

    return { items };
  }

  async approve(
    actor: PolicySubject,
    videoId: string,
    context: AccessPolicyContext,
  ): Promise<VideoView> {
    return this.decide(actor, videoId, 'APPROVED', null, context);
  }

  async reject(
    actor: PolicySubject,
    videoId: string,
    reason: string,
    context: AccessPolicyContext,
  ): Promise<VideoView> {
    return this.decide(actor, videoId, 'REJECTED', reason, context);
  }

  async takedown(
    actor: PolicySubject,
    videoId: string,
    reason: string | null,
    context: AccessPolicyContext,
  ): Promise<VideoView> {
    const row = await this.videos.findById(videoId);

    if (row === null || row.deletedAt !== null) throw new NotFoundException();
    if (row.ownerUserId === actor.id) throw new ForbiddenException();

    const removed = await this.videos.takedown(videoId, actor.id, new Date());

    if (!removed) throw new ConflictException();

    await this.record(VIDEO_AUDIT_ACTIONS.REMOVED, actor, videoId, context, {
      ...(reason === null ? {} : { reason }),
    });

    const after = await this.videos.findById(videoId);

    if (after === null) throw new NotFoundException();

    return this.toViewWithCounts(after);
  }

  private async decide(
    actor: PolicySubject,
    videoId: string,
    status: 'APPROVED' | 'REJECTED',
    reason: string | null,
    context: AccessPolicyContext,
  ): Promise<VideoView> {
    const row = await this.videos.findById(videoId);

    if (row === null || row.deletedAt !== null) throw new NotFoundException();
    // A second pair of eyes: nobody decides on their own clip.
    if (row.ownerUserId === actor.id) throw new ForbiddenException();

    const decided = await this.videos.decide(videoId, status, actor.id, reason, new Date());

    if (decided === null) throw new ConflictException();

    await this.record(
      status === 'APPROVED' ? VIDEO_AUDIT_ACTIONS.APPROVED : VIDEO_AUDIT_ACTIONS.REJECTED,
      actor,
      videoId,
      context,
      reason === null ? {} : { reason },
    );

    return this.toViewWithCounts(decided);
  }

  // ---------------------------------------------------------------- internals

  private async requireProfileId(actor: PolicySubject): Promise<string> {
    const profile = await this.prisma.athleteProfile.findFirst({
      where: { userId: actor.id },
      select: { id: true },
    });

    if (profile === null) throw new NotFoundException();

    return profile.id;
  }

  private async requirePublicVideo(videoId: string): Promise<VideoRow> {
    const row = await this.videos.findPublic(videoId);

    if (row === null) throw new NotFoundException();

    return row;
  }

  private async links(row: VideoRow): Promise<PlaybackLinks> {
    const secret = this.requireSecret();

    if (row.publicKey === null || row.posterKey === null) throw new ServiceUnavailableException();

    const now = Date.now();
    // A pending clip is only ever streamed through the owner's own link.
    const owner = row.status !== 'APPROVED';

    return {
      videoPath: `/public/videos/file/${issueVideoPlaybackToken({
        secret,
        videoId: row.id,
        asset: 'video',
        owner,
        ttlSeconds: VIDEO_PLAYBACK_TTL_SECONDS,
        nowMs: now,
      })}`,
      posterPath: `/public/videos/file/${issueVideoPlaybackToken({
        secret,
        videoId: row.id,
        asset: 'poster',
        owner,
        ttlSeconds: VIDEO_PLAYBACK_TTL_SECONDS,
        nowMs: now,
      })}`,
      expiresInSeconds: VIDEO_PLAYBACK_TTL_SECONDS,
    };
  }

  private requireSecret(): string {
    if (this.secret === undefined) throw new ServiceUnavailableException();

    return this.secret;
  }

  private async asset(
    key: string | null,
    contentType: string,
    rangeHeader: string | undefined,
  ): Promise<StreamedAsset> {
    if (key === null) throw new NotFoundException();

    let bytes: Buffer;

    try {
      bytes = await this.storage.get(key);
    } catch {
      this.logger.warn({ action: 'athlete.video.stream', stage: 'storage' }, 'video read failed');

      throw new ServiceUnavailableException();
    }

    const range = parseRange(rangeHeader, bytes.length);

    if (range === null) {
      return { bytes, contentType, totalBytes: bytes.length, range: null };
    }

    return {
      bytes: bytes.subarray(range.start, range.end + 1),
      contentType,
      totalBytes: bytes.length,
      range,
    };
  }

  /**
   * The antivirus gate in front of ffmpeg.
   *
   * An infection, a scanner that cannot be reached and a deployment with no
   * scanner at all end the same way: the clip is refused and no byte is written.
   * The distinction stays in the log, never in the answer.
   */
  private async scan(bytes: Buffer): Promise<void> {
    try {
      await this.scanner.scan(bytes);
    } catch {
      this.logger.warn(
        { action: VIDEO_AUDIT_ACTIONS.UPLOADED, stage: 'scan' },
        'video scan refused',
      );

      throw new VideoProcessingError();
    }
  }

  private async seal(plaintext: Buffer, objectKey: string) {
    try {
      return await this.crypto.encrypt(plaintext, objectKey);
    } catch {
      this.logger.warn(
        { action: VIDEO_AUDIT_ACTIONS.UPLOADED, stage: 'encrypt' },
        'encrypt failed',
      );

      throw new ServiceUnavailableException();
    }
  }

  private async store(key: string, bytes: Buffer, stage: string): Promise<void> {
    try {
      await this.storage.put(key, bytes);
    } catch {
      this.logger.warn({ action: VIDEO_AUDIT_ACTIONS.UPLOADED, stage }, 'store failed');

      throw new ServiceUnavailableException();
    }
  }

  private async discard(keys: readonly string[]): Promise<void> {
    for (const key of keys) {
      try {
        await this.storage.delete(key);
      } catch {
        // Nothing else to do, and nothing to tell the caller.
      }
    }
  }

  private async record(
    action: string,
    actor: PolicySubject,
    videoId: string,
    context: AccessPolicyContext,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    try {
      await this.audit.record({
        action,
        actorId: actor.id,
        actorRole: String(actor.role),
        requestId: context.requestId,
        ip: context.ip,
        targetType: AUDIT_TARGET_TYPE,
        targetId: videoId,
        metadata: { videoId, ...extra },
      });
    } catch {
      this.logger.warn({ action, stage: 'audit' }, 'video action not recorded');
    }
  }

  private async toViewWithCounts(row: VideoRow): Promise<VideoView> {
    return {
      ...toVideoView(row),
      likeCount: await this.videos.countLikes(row.id),
      commentCount: await this.videos.countComments(row.id),
    };
  }

  private async toView(row: VideoRow): Promise<VideoView> {
    return this.toViewWithCounts(row);
  }
}

function toVideoView(row: VideoRow): VideoView {
  return {
    id: row.id,
    caption: row.caption,
    status: row.status,
    durationSeconds: row.durationSeconds,
    width: row.width,
    height: row.height,
    sizeBytes: row.sizeBytes,
    createdAt: row.createdAt.toISOString(),
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    rejectionReason: row.rejectionReason,
    viewCount: row.viewCount,
    likeCount: 0,
    commentCount: 0,
  };
}

function toCommentView(row: CommentRow, ownerUserId: string): CommentView {
  return {
    id: row.id,
    author: row.authorUserId === ownerUserId ? 'athlete' : 'member',
    body: row.body,
    createdAt: row.createdAt.toISOString(),
  };
}

/** mp4 starts with a 4-byte size then `ftyp`; webm starts with the EBML magic. */
export function looksLikeVideo(bytes: Buffer, type: VideoContentType): boolean {
  if (type === 'video/mp4') {
    return bytes.length >= 12 && bytes.subarray(4, 8).toString('latin1') === 'ftyp';
  }

  return (
    bytes.length >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  );
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}
