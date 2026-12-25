import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import type {
  NewsImageInput,
  NewsImageRow,
  NewsItemPatch,
  NewsItemRow,
  NewsRepository,
  NewNewsItem,
} from './news.repository';

const NEWS_FIELDS = {
  id: true,
  publishedAt: true,
  titleFa: true,
  summaryFa: true,
  bodyFa: true,
  titleEn: true,
  summaryEn: true,
  bodyEn: true,
  titleTr: true,
  summaryTr: true,
  bodyTr: true,
  titleAr: true,
  summaryAr: true,
  bodyAr: true,
  createdById: true,
  updatedById: true,
  createdAt: true,
  updatedAt: true,
  image: { select: { updatedAt: true } },
} satisfies Prisma.NewsItemSelect;

const NEWS_IMAGE_FIELDS = {
  bytes: true,
  contentType: true,
  sizeBytes: true,
  sha256: true,
  updatedAt: true,
} as const;

type NewsModel = Prisma.NewsItemGetPayload<{ select: typeof NEWS_FIELDS }>;

/** Rebuilds the row so the relation key never leaves the repository. */
function toRow(model: NewsModel): NewsItemRow {
  return {
    id: model.id,
    publishedAt: model.publishedAt,
    titleFa: model.titleFa,
    summaryFa: model.summaryFa,
    bodyFa: model.bodyFa,
    titleEn: model.titleEn,
    summaryEn: model.summaryEn,
    bodyEn: model.bodyEn,
    titleTr: model.titleTr,
    summaryTr: model.summaryTr,
    bodyTr: model.bodyTr,
    titleAr: model.titleAr,
    summaryAr: model.summaryAr,
    bodyAr: model.bodyAr,
    createdById: model.createdById,
    updatedById: model.updatedById,
    createdAt: model.createdAt,
    updatedAt: model.updatedAt,
    imageUpdatedAt: model.image === null ? null : model.image.updatedAt,
  };
}

/**
 * The `news_items` and `news_images` tables.
 *
 * The list is a keyset read ordered by the publishing day (newest first), then
 * the unique id - a total order, so two reads agree on where a page ends.
 */
@Injectable()
export class PrismaNewsRepository implements NewsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async list(limit: number, cursor: string | undefined): Promise<NewsItemRow[]> {
    const rows: NewsModel[] = await this.prisma.newsItem.findMany({
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(cursor === undefined ? {} : { cursor: { id: cursor }, skip: 1 }),
      select: NEWS_FIELDS,
    });

    return rows.map(toRow);
  }

  async findById(newsId: string, tx?: Prisma.TransactionClient): Promise<NewsItemRow | null> {
    const client = tx ?? this.prisma;
    const row: NewsModel | null = await client.newsItem.findUnique({
      where: { id: newsId },
      select: NEWS_FIELDS,
    });

    return row === null ? null : toRow(row);
  }

  async create(input: NewNewsItem, tx: Prisma.TransactionClient): Promise<NewsItemRow> {
    const row: NewsModel = await tx.newsItem.create({ data: input, select: NEWS_FIELDS });

    return toRow(row);
  }

  async update(
    newsId: string,
    patch: NewsItemPatch,
    tx: Prisma.TransactionClient,
  ): Promise<number> {
    const result = await tx.newsItem.updateMany({ where: { id: newsId }, data: patch });

    return result.count;
  }

  async delete(newsId: string, tx: Prisma.TransactionClient): Promise<number> {
    const result = await tx.newsItem.deleteMany({ where: { id: newsId } });

    return result.count;
  }

  async upsertImage(
    newsId: string,
    image: NewsImageInput,
    updatedById: string,
    tx: Prisma.TransactionClient,
  ): Promise<number> {
    const changed = await this.touch(newsId, updatedById, tx);

    if (changed === 0) return 0;

    // A fresh `Uint8Array` is what the generated client types take for a Bytes column.
    const picture = {
      bytes: Uint8Array.from(image.bytes),
      contentType: image.contentType,
      sizeBytes: image.sizeBytes,
      sha256: image.sha256,
    };

    await tx.newsImage.upsert({
      where: { newsId },
      create: { newsId, ...picture },
      update: picture,
    });

    return 1;
  }

  async deleteImage(
    newsId: string,
    updatedById: string,
    tx: Prisma.TransactionClient,
  ): Promise<number> {
    const changed = await this.touch(newsId, updatedById, tx);

    if (changed === 0) return 0;

    const removed = await tx.newsImage.deleteMany({ where: { newsId } });

    return removed.count;
  }

  async findImageById(newsId: string): Promise<NewsImageRow | null> {
    const row = await this.prisma.newsImage.findUnique({
      where: { newsId },
      select: NEWS_IMAGE_FIELDS,
    });

    if (row === null) return null;

    return {
      bytes: Buffer.from(row.bytes),
      contentType: row.contentType,
      sizeBytes: row.sizeBytes,
      sha256: row.sha256,
      updatedAt: row.updatedAt,
    };
  }

  /** Bumps who touched the item (and, through `@updatedAt`, when); 0 means missing. */
  private async touch(
    newsId: string,
    updatedById: string,
    tx: Prisma.TransactionClient,
  ): Promise<number> {
    const result = await tx.newsItem.updateMany({
      where: { id: newsId },
      data: { updatedById },
    });

    return result.count;
  }
}
