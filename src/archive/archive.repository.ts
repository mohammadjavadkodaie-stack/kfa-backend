import type { Prisma } from '@prisma/client';

/**
 * Persistence boundary for the archive of past broadcasts (stage 27).
 *
 * A row is one YouTube video with its title, optional description and the day
 * of the bout. The list is ordered by that day, newest first, with the unique
 * id as the tie-breaker, so the cursor page is stable between two reads.
 */

/** DI token so the Prisma implementation can be swapped in tests. */
export const ARCHIVE_REPOSITORY = Symbol('ARCHIVE_REPOSITORY');

/** The columns one archive row carries. */
export interface ArchiveVideoRow {
  readonly id: string;
  readonly videoId: string;
  readonly title: string;
  readonly description: string | null;
  readonly eventDate: Date;
  readonly createdById: string;
  readonly updatedById: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** What a creation needs; the two staff columns come from the verified token. */
export interface NewArchiveVideo {
  readonly videoId: string;
  readonly title: string;
  readonly description: string | null;
  readonly eventDate: Date;
  readonly createdById: string;
  readonly updatedById: string;
}

/** Only the correctable fields; the video id may change, the row keeps its id. */
export interface ArchiveVideoPatch {
  readonly videoId?: string;
  readonly title?: string;
  readonly description?: string | null;
  readonly eventDate?: Date;
  readonly updatedById: string;
}

export interface ArchiveVideoRepository {
  /**
   * Newest event first, at most `limit + 1` rows: the extra row is how the
   * service knows there is a next page without a second query.
   */
  list(limit: number, cursor: string | undefined): Promise<ArchiveVideoRow[]>;

  /** One row by id; `null` when it does not exist. */
  findById(archiveId: string, tx?: Prisma.TransactionClient): Promise<ArchiveVideoRow | null>;

  /** One row by its YouTube id; `null` when the video is not filed yet. */
  findByVideoId(videoId: string, tx?: Prisma.TransactionClient): Promise<ArchiveVideoRow | null>;

  create(input: NewArchiveVideo, tx: Prisma.TransactionClient): Promise<ArchiveVideoRow>;

  /** One UPDATE of one row; the number of rows changed. */
  update(
    archiveId: string,
    patch: ArchiveVideoPatch,
    tx: Prisma.TransactionClient,
  ): Promise<number>;

  /** One DELETE of one row; the number of rows removed. */
  delete(archiveId: string, tx: Prisma.TransactionClient): Promise<number>;
}
