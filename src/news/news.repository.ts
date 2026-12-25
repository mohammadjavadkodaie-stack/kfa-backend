import type { Prisma } from '@prisma/client';

/**
 * Persistence boundary for the news page (stage 28).
 *
 * A row carries the twelve text columns (four languages x title/summary/body),
 * the publishing day and the moment the optional picture last changed. The list
 * is ordered by the publishing day, newest first, with the unique id as the
 * tie-breaker, so the cursor page is stable between two reads.
 */

/** DI token so the Prisma implementation can be swapped in tests. */
export const NEWS_REPOSITORY = Symbol('NEWS_REPOSITORY');

/** The columns of one news item the staff side may see. */
export interface NewsItemRow {
  readonly id: string;
  readonly publishedAt: Date;
  readonly titleFa: string;
  readonly summaryFa: string | null;
  readonly bodyFa: string | null;
  readonly titleEn: string | null;
  readonly summaryEn: string | null;
  readonly bodyEn: string | null;
  readonly titleTr: string | null;
  readonly summaryTr: string | null;
  readonly bodyTr: string | null;
  readonly titleAr: string | null;
  readonly summaryAr: string | null;
  readonly bodyAr: string | null;
  readonly createdById: string;
  readonly updatedById: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  /** When the picture was last replaced; `null` when the item has none. */
  readonly imageUpdatedAt: Date | null;
}

/** What a creation needs; the two staff columns come from the verified token. */
export interface NewNewsItem {
  readonly publishedAt: Date;
  readonly titleFa: string;
  readonly summaryFa: string | null;
  readonly bodyFa: string | null;
  readonly titleEn: string | null;
  readonly summaryEn: string | null;
  readonly bodyEn: string | null;
  readonly titleTr: string | null;
  readonly summaryTr: string | null;
  readonly bodyTr: string | null;
  readonly titleAr: string | null;
  readonly summaryAr: string | null;
  readonly bodyAr: string | null;
  readonly createdById: string;
  readonly updatedById: string;
}

/** Only the correctable fields; the item keeps its id. */
export type NewsItemPatch = Partial<NewNewsItem> & { readonly updatedById: string };

/** The bytes of one news picture, as the image route serves them. */
export interface NewsImageRow {
  readonly bytes: Buffer;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly updatedAt: Date;
}

/** What one picture write stores. */
export interface NewsImageInput {
  readonly bytes: Buffer;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
}

export interface NewsRepository {
  /**
   * Newest publishing day first, at most `limit + 1` rows: the extra row is how
   * the service knows there is a next page without a second query.
   */
  list(limit: number, cursor: string | undefined): Promise<NewsItemRow[]>;

  /** One item by id; `null` when it does not exist. */
  findById(newsId: string, tx?: Prisma.TransactionClient): Promise<NewsItemRow | null>;

  create(input: NewNewsItem, tx: Prisma.TransactionClient): Promise<NewsItemRow>;

  /** One UPDATE of one row; the number of rows changed. */
  update(newsId: string, patch: NewsItemPatch, tx: Prisma.TransactionClient): Promise<number>;

  /** One DELETE of one row; the number of rows removed. */
  delete(newsId: string, tx: Prisma.TransactionClient): Promise<number>;

  /** Replaces the one picture of an item; `0` means the item is missing. */
  upsertImage(
    newsId: string,
    image: NewsImageInput,
    updatedById: string,
    tx: Prisma.TransactionClient,
  ): Promise<number>;

  /** Drops the picture of an item; the number of pictures removed. */
  deleteImage(newsId: string, updatedById: string, tx: Prisma.TransactionClient): Promise<number>;

  /** The bytes of one picture; `null` when the item has none. */
  findImageById(newsId: string): Promise<NewsImageRow | null>;
}
