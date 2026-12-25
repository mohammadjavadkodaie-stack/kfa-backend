import { createHash } from 'node:crypto';
import { Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { PolicySubject } from '../auth/policy/access-policy';
import type { AccessPolicyContext } from '../auth/policy/access-policy.service';
import { PrismaService } from '../database/prisma.service';
import { DEFAULT_NEWS_PAGE_SIZE, MAX_NEWS_PAGE_SIZE } from './news.dto';
import type { NewsCreateInput, NewsPatchInput } from './news.dto';
import type { NewsImageUpload } from './news-image.dto';
import {
  NEWS_REPOSITORY,
  type NewsImageRow,
  type NewsItemRow,
  type NewsRepository,
} from './news.repository';

/** The closed set of audit actions this feature writes. */
export const NEWS_AUDIT_ACTIONS = {
  CREATED: 'news.created',
  UPDATED: 'news.updated',
  DELETED: 'news.deleted',
  IMAGE_UPDATED: 'news.image_updated',
  IMAGE_REMOVED: 'news.image_removed',
} as const;

/** The audit target of a news route. */
const NEWS_TARGET_TYPE = 'news_item';

/** One page of the news list. */
export interface NewsPage {
  readonly items: readonly NewsItemRow[];
  readonly nextCursor: string | null;
}

/**
 * Staff-side news: add, correct, remove news items and their optional picture.
 *
 * Each write and its audit row share one transaction, like every other staff
 * write: a row whose actor was not recorded must not exist, so a failing audit
 * rolls the write back and answers 503. The audit records which columns changed,
 * never their values.
 */
@Injectable()
export class NewsService {
  constructor(
    @Inject(NEWS_REPOSITORY) private readonly repository: NewsRepository,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(NewsService.name);
  }

  /** Adds one news item and writes its audit row in the same transaction. */
  async create(
    input: NewsCreateInput,
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<NewsItemRow> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.repository.create(
        { ...input, createdById: actor.id, updatedById: actor.id },
        tx,
      );

      await this.record(NEWS_AUDIT_ACTIONS.CREATED, actor, row.id, context, tx, {
        newsId: row.id,
      });

      return row;
    });
  }

  /** Corrects one item; the audit records the changed column names only. */
  async update(
    newsId: string,
    input: NewsPatchInput,
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<NewsItemRow> {
    const patch = { ...input, updatedById: actor.id };
    const fields = Object.keys(input);

    const row = await this.prisma.$transaction(async (tx) => {
      const changed = await this.repository.update(newsId, patch, tx);

      if (changed === 0) return null;

      await this.record(NEWS_AUDIT_ACTIONS.UPDATED, actor, newsId, context, tx, {
        newsId,
        fields,
      });

      return this.repository.findById(newsId, tx);
    });

    if (row === null) throw new NotFoundException();

    return row;
  }

  /** Removes one item; a repeated delete is the same generic 404. */
  async delete(newsId: string, actor: PolicySubject, context: AccessPolicyContext): Promise<void> {
    const removed = await this.prisma.$transaction(async (tx) => {
      const changed = await this.repository.delete(newsId, tx);

      if (changed === 0) return false;

      await this.record(NEWS_AUDIT_ACTIONS.DELETED, actor, newsId, context, tx, { newsId });

      return true;
    });

    if (!removed) throw new NotFoundException();
  }

  /** Newest publishing day first, one page. */
  async list(limit?: number, cursor?: string): Promise<NewsPage> {
    const capped = Math.min(limit ?? DEFAULT_NEWS_PAGE_SIZE, MAX_NEWS_PAGE_SIZE);
    const rows = await this.repository.list(capped + 1, cursor);

    if (rows.length <= capped) return { items: rows, nextCursor: null };

    const items = rows.slice(0, capped);
    const last = items.at(-1);

    return { items, nextCursor: last === undefined ? null : last.id };
  }

  /** One item by id; a missing one is the generic 404. */
  async get(newsId: string): Promise<NewsItemRow> {
    const row = await this.repository.findById(newsId);

    if (row === null) throw new NotFoundException();

    return row;
  }

  /**
   * Stores the optional picture of an item, replacing any previous one. The
   * digest of the bytes is the ETag the public route answers with.
   */
  async replaceImage(
    newsId: string,
    upload: NewsImageUpload,
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<NewsItemRow> {
    const image = {
      bytes: upload.bytes,
      contentType: upload.contentType,
      sizeBytes: upload.bytes.length,
      sha256: createHash('sha256').update(upload.bytes).digest('hex'),
    };

    const row = await this.prisma.$transaction(async (tx) => {
      const changed = await this.repository.upsertImage(newsId, image, actor.id, tx);

      if (changed === 0) return null;

      await this.record(NEWS_AUDIT_ACTIONS.IMAGE_UPDATED, actor, newsId, context, tx, {
        newsId,
        contentType: image.contentType,
        sizeBytes: image.sizeBytes,
      });

      return this.repository.findById(newsId, tx);
    });

    if (row === null) throw new NotFoundException();

    return row;
  }

  /** Drops the picture of an item; an item without one keeps its card. */
  async clearImage(
    newsId: string,
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<NewsItemRow> {
    const row = await this.prisma.$transaction(async (tx) => {
      const removed = await this.repository.deleteImage(newsId, actor.id, tx);

      if (removed > 0) {
        await this.record(NEWS_AUDIT_ACTIONS.IMAGE_REMOVED, actor, newsId, context, tx, { newsId });
      }

      return this.repository.findById(newsId, tx);
    });

    if (row === null) throw new NotFoundException();

    return row;
  }

  /** The bytes of one picture; `null` when the item has none. */
  image(newsId: string): Promise<NewsImageRow | null> {
    return this.repository.findImageById(newsId);
  }

  /** One audit row, inside the caller's transaction. */
  private async record(
    action: string,
    actor: PolicySubject,
    newsId: string,
    context: AccessPolicyContext,
    tx: Prisma.TransactionClient,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.audit.record(
        {
          action,
          actorId: actor.id,
          actorRole: String(actor.role),
          targetType: NEWS_TARGET_TYPE,
          targetId: newsId,
          requestId: context.requestId,
          ip: context.ip,
          metadata,
        },
        tx,
      );
    } catch {
      this.logger.warn({ requestId: context.requestId, action }, 'staff news audit failed');

      throw new ServiceUnavailableException();
    }
  }
}
