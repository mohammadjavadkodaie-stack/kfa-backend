import { Injectable } from '@nestjs/common';
import type { Prisma, VideoStatus as PrismaVideoStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import type {
  CommentRow,
  PageQuery,
  ReportedVideoRow,
  VideoInsert,
  VideoRepository,
  VideoRow,
} from './video.repository';
import type { VideoContentType } from './media.constants';

/** The owner of a clip is the user behind its profile; nothing else is selected. */
type Row = Prisma.AthleteVideoGetPayload<{
  include: { profile: { select: { userId: true } } };
}>;

function toRow(row: Row): VideoRow {
  return {
    id: row.id,
    athleteProfileId: row.athleteProfileId,
    ownerUserId: row.profile.userId,
    caption: row.caption,
    status: row.status,
    durationSeconds: row.durationSeconds,
    width: row.width,
    height: row.height,
    contentType: row.contentType as VideoContentType,
    sizeBytes: row.sizeBytes,
    sha256: row.sha256,
    objectKey: row.objectKey,
    keyId: row.keyId,
    wrappedDek: Buffer.from(row.wrappedDek),
    iv: Buffer.from(row.iv),
    authTag: Buffer.from(row.authTag),
    publicKey: row.publicKey,
    publicSizeBytes: row.publicSizeBytes,
    posterKey: row.posterKey,
    viewCount: row.viewCount,
    createdAt: row.createdAt,
    reviewedAt: row.reviewedAt,
    rejectionReason: row.rejectionReason,
    deletedAt: row.deletedAt,
  };
}

const OWNER = { include: { profile: { select: { userId: true } } } } as const;

function toComment(row: {
  id: string;
  videoId: string;
  authorUserId: string;
  body: string;
  createdAt: Date;
}): CommentRow {
  return {
    id: row.id,
    videoId: row.videoId,
    authorUserId: row.authorUserId,
    body: row.body,
    createdAt: row.createdAt,
  };
}

@Injectable()
export class PrismaVideoRepository implements VideoRepository {
  constructor(private readonly prisma: PrismaService) {}

  async insert(input: VideoInsert, tx?: Prisma.TransactionClient): Promise<VideoRow> {
    const client = tx ?? this.prisma;
    const row = await client.athleteVideo.create({
      data: {
        ...input,
        // `Bytes` columns take a plain Uint8Array; the copy keeps the caller's
        // buffers private, exactly like the document repository does.
        wrappedDek: new Uint8Array(input.wrappedDek),
        iv: new Uint8Array(input.iv),
        authTag: new Uint8Array(input.authTag),
      },
      ...OWNER,
    });

    return toRow(row);
  }

  async findForOwner(videoId: string, ownerUserId: string): Promise<VideoRow | null> {
    const row = await this.prisma.athleteVideo.findFirst({
      where: { id: videoId, deletedAt: null, profile: { userId: ownerUserId } },
      ...OWNER,
    });

    return row === null ? null : toRow(row);
  }

  async findPublic(videoId: string): Promise<VideoRow | null> {
    const row = await this.prisma.athleteVideo.findFirst({
      where: { id: videoId, status: 'APPROVED', deletedAt: null },
      ...OWNER,
    });

    return row === null ? null : toRow(row);
  }

  async findById(videoId: string): Promise<VideoRow | null> {
    const row = await this.prisma.athleteVideo.findUnique({ where: { id: videoId }, ...OWNER });

    return row === null ? null : toRow(row);
  }

  async listForProfile(profileId: string): Promise<VideoRow[]> {
    const rows = await this.prisma.athleteVideo.findMany({
      where: { athleteProfileId: profileId, deletedAt: null },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...OWNER,
    });

    return rows.map(toRow);
  }

  async listApproved(profileId: string, page: PageQuery): Promise<VideoRow[]> {
    const rows = await this.prisma.athleteVideo.findMany({
      where: { athleteProfileId: profileId, status: 'APPROVED', deletedAt: null },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: page.limit + 1,
      ...(page.cursor === undefined ? {} : { cursor: { id: page.cursor }, skip: 1 }),
      ...OWNER,
    });

    return rows.map(toRow);
  }

  async countActive(profileId: string): Promise<number> {
    return this.prisma.athleteVideo.count({
      where: {
        athleteProfileId: profileId,
        deletedAt: null,
        status: { in: ['PENDING', 'APPROVED'] },
      },
    });
  }

  async markDeleted(videoId: string, ownerUserId: string, at: Date): Promise<boolean> {
    const result = await this.prisma.athleteVideo.updateMany({
      where: { id: videoId, deletedAt: null, profile: { userId: ownerUserId } },
      data: { deletedAt: at },
    });

    return result.count === 1;
  }

  async listPending(page: PageQuery): Promise<VideoRow[]> {
    const rows = await this.prisma.athleteVideo.findMany({
      where: { status: 'PENDING', deletedAt: null },
      // Oldest first: a queue is a queue.
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: page.limit + 1,
      ...(page.cursor === undefined ? {} : { cursor: { id: page.cursor }, skip: 1 }),
      ...OWNER,
    });

    return rows.map(toRow);
  }

  async listReported(page: PageQuery): Promise<ReportedVideoRow[]> {
    const grouped = await this.prisma.videoReport.groupBy({
      by: ['videoId'],
      _count: { videoId: true },
      _max: { createdAt: true },
      orderBy: [{ _count: { videoId: 'desc' } }, { videoId: 'asc' }],
      take: page.limit,
    });

    return grouped.map((row) => ({
      videoId: row.videoId,
      reports: row._count.videoId,
      lastReportedAt: row._max.createdAt ?? new Date(0),
    }));
  }

  async decide(
    videoId: string,
    status: 'APPROVED' | 'REJECTED',
    reviewerId: string,
    reason: string | null,
    at: Date,
  ): Promise<VideoRow | null> {
    const updated = await this.prisma.athleteVideo.updateMany({
      where: { id: videoId, status: 'PENDING', deletedAt: null },
      data: {
        status: status as PrismaVideoStatus,
        reviewedAt: at,
        reviewedById: reviewerId,
        rejectionReason: reason,
      },
    });

    if (updated.count !== 1) return null;

    return this.findById(videoId);
  }

  async takedown(videoId: string, reviewerId: string, at: Date): Promise<boolean> {
    const updated = await this.prisma.athleteVideo.updateMany({
      where: { id: videoId, status: { in: ['APPROVED', 'PENDING'] }, deletedAt: null },
      data: { status: 'REMOVED', reviewedAt: at, reviewedById: reviewerId },
    });

    return updated.count === 1;
  }

  async countReports(videoId: string): Promise<number> {
    return this.prisma.videoReport.count({ where: { videoId } });
  }

  async addLike(videoId: string, userId: string): Promise<void> {
    // `skipDuplicates` makes a second tap a no-op instead of an error.
    await this.prisma.videoLike.createMany({ data: [{ videoId, userId }], skipDuplicates: true });
  }

  async removeLike(videoId: string, userId: string): Promise<void> {
    await this.prisma.videoLike.deleteMany({ where: { videoId, userId } });
  }

  async countLikes(videoId: string): Promise<number> {
    return this.prisma.videoLike.count({ where: { videoId } });
  }

  async likesBy(videoId: string, userId: string): Promise<boolean> {
    const row = await this.prisma.videoLike.findUnique({
      where: { videoId_userId: { videoId, userId } },
      select: { id: true },
    });

    return row !== null;
  }

  async addView(videoId: string, viewerKey: string): Promise<number> {
    return this.prisma.$transaction(
      async (tx) => {
        const inserted = await tx.videoView.createMany({
          data: [{ videoId, viewerKey }],
          skipDuplicates: true,
        });

        if (inserted.count === 1) {
          const updated = await tx.athleteVideo.update({
            where: { id: videoId },
            data: { viewCount: { increment: 1 } },
            select: { viewCount: true },
          });

          return updated.viewCount;
        }

        const row = await tx.athleteVideo.findUniqueOrThrow({
          where: { id: videoId },
          select: { viewCount: true },
        });

        return row.viewCount;
      },
      { maxWait: 5_000, timeout: 10_000 },
    );
  }

  async addComment(input: {
    readonly videoId: string;
    readonly authorUserId: string;
    readonly body: string;
  }): Promise<CommentRow> {
    const row = await this.prisma.videoComment.create({ data: { ...input } });

    return toComment(row);
  }

  async listComments(videoId: string, page: PageQuery): Promise<CommentRow[]> {
    const rows = await this.prisma.videoComment.findMany({
      where: { videoId, hiddenAt: null },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: page.limit + 1,
      ...(page.cursor === undefined ? {} : { cursor: { id: page.cursor }, skip: 1 }),
    });

    return rows.map(toComment);
  }

  async countComments(videoId: string): Promise<number> {
    return this.prisma.videoComment.count({ where: { videoId, hiddenAt: null } });
  }

  async deleteOwnComment(
    commentId: string,
    videoId: string,
    authorUserId: string,
  ): Promise<boolean> {
    const result = await this.prisma.videoComment.deleteMany({
      where: { id: commentId, videoId, authorUserId },
    });

    return result.count === 1;
  }

  async addReport(input: {
    readonly videoId: string;
    readonly reporterUserId: string;
    readonly reason: 'SPAM' | 'ABUSE' | 'NUDITY' | 'OTHER';
    readonly note: string | null;
  }): Promise<'created' | 'duplicate' | 'missing'> {
    const video = await this.prisma.athleteVideo.findFirst({
      where: { id: input.videoId, status: 'APPROVED', deletedAt: null },
      select: { id: true },
    });

    if (video === null) return 'missing';

    const inserted = await this.prisma.videoReport.createMany({
      data: [input],
      skipDuplicates: true,
    });

    return inserted.count === 1 ? 'created' : 'duplicate';
  }
}
