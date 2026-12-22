import type { Prisma } from '@prisma/client';
import type { PhotoReportReason } from '@prisma/client';
import type { VideoContentType } from './media.constants';

/**
 * Persistence boundary for video clips and the three things attached to them.
 *
 * Every read that is meant for the owner is keyed by the owner's user id, and
 * every public read names the APPROVED status itself, so a repository method can
 * never hand a pending clip to a page by accident.
 */

export type VideoStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'REMOVED';

/** One stored clip. The envelope travels because it is the only way back to the bytes. */
export interface VideoRow {
  readonly id: string;
  readonly athleteProfileId: string;
  readonly ownerUserId: string;
  readonly caption: string | null;
  readonly status: VideoStatus;
  readonly durationSeconds: number;
  readonly width: number;
  readonly height: number;
  readonly contentType: VideoContentType;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly objectKey: string;
  readonly keyId: string;
  readonly wrappedDek: Buffer;
  readonly iv: Buffer;
  readonly authTag: Buffer;
  readonly publicKey: string | null;
  readonly publicSizeBytes: number | null;
  readonly posterKey: string | null;
  readonly viewCount: number;
  readonly createdAt: Date;
  readonly reviewedAt: Date | null;
  readonly rejectionReason: string | null;
  readonly deletedAt: Date | null;
}

export interface VideoInsert {
  readonly athleteProfileId: string;
  readonly caption: string | null;
  readonly durationSeconds: number;
  readonly width: number;
  readonly height: number;
  readonly contentType: VideoContentType;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly objectKey: string;
  readonly keyId: string;
  readonly wrappedDek: Buffer;
  readonly iv: Buffer;
  readonly authTag: Buffer;
  readonly publicKey: string;
  readonly publicSizeBytes: number;
  readonly posterKey: string;
}

export interface PageQuery {
  readonly limit: number;
  /** The id of the previous page's last row. */
  readonly cursor?: string;
}

/** One comment as a page shows it: never the author's address or name. */
export interface CommentRow {
  readonly id: string;
  readonly videoId: string;
  readonly authorUserId: string;
  readonly body: string;
  readonly createdAt: Date;
}

export interface ReportedVideoRow {
  readonly videoId: string;
  readonly reports: number;
  readonly lastReportedAt: Date;
}

export const VIDEO_REPOSITORY = Symbol('VIDEO_REPOSITORY');

export interface VideoRepository {
  insert(input: VideoInsert, tx?: Prisma.TransactionClient): Promise<VideoRow>;
  /** The caller's own clip, whatever its status; `null` for a foreign or missing id. */
  findForOwner(videoId: string, ownerUserId: string): Promise<VideoRow | null>;
  /** A clip the public may stream: APPROVED and not deleted, decided at read time. */
  findPublic(videoId: string): Promise<VideoRow | null>;
  findById(videoId: string): Promise<VideoRow | null>;
  /** Everything one profile holds, newest first; the owner's own list. */
  listForProfile(profileId: string): Promise<VideoRow[]>;
  /** One page of approved clips, newest first. */
  listApproved(profileId: string, page: PageQuery): Promise<VideoRow[]>;
  /** Pending and approved clips together, because both consume the quota. */
  countActive(profileId: string): Promise<number>;
  /** A soft delete: the row and its trail stay, the clip leaves every list. */
  markDeleted(videoId: string, ownerUserId: string, at: Date): Promise<boolean>;

  // Moderation -------------------------------------------------------------
  listPending(page: PageQuery): Promise<VideoRow[]>;
  listReported(page: PageQuery): Promise<ReportedVideoRow[]>;
  /** One conditional UPDATE: only a PENDING clip can be decided. */
  decide(
    videoId: string,
    status: 'APPROVED' | 'REJECTED',
    reviewerId: string,
    reason: string | null,
    at: Date,
  ): Promise<VideoRow | null>;
  /** Takes a published or pending clip out of the public view; final for that clip. */
  takedown(videoId: string, reviewerId: string, at: Date): Promise<boolean>;
  countReports(videoId: string): Promise<number>;

  // People ----------------------------------------------------------------
  addLike(videoId: string, userId: string): Promise<void>;
  removeLike(videoId: string, userId: string): Promise<void>;
  countLikes(videoId: string): Promise<number>;
  likesBy(videoId: string, userId: string): Promise<boolean>;
  /** Records one unique view and answers the new count; a repeat is not counted. */
  addView(videoId: string, viewerKey: string): Promise<number>;
  addComment(input: {
    readonly videoId: string;
    readonly authorUserId: string;
    readonly body: string;
  }): Promise<CommentRow>;
  listComments(videoId: string, page: PageQuery): Promise<CommentRow[]>;
  countComments(videoId: string): Promise<number>;
  /** The author withdraws their own comment; anybody else gets `false`. */
  deleteOwnComment(commentId: string, videoId: string, authorUserId: string): Promise<boolean>;
  addReport(input: {
    readonly videoId: string;
    readonly reporterUserId: string;
    readonly reason: PhotoReportReason;
    readonly note: string | null;
  }): Promise<'created' | 'duplicate' | 'missing'>;
}
