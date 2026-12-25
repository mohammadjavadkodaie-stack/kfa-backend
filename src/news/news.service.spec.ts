import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuditRecordInput, AuditService } from '../audit/audit.service';
import type { PolicySubject } from '../auth/policy/access-policy';
import type { AccessPolicyContext } from '../auth/policy/access-policy.service';
import { Role } from '../auth/roles';
import type { PrismaService } from '../database/prisma.service';
import type { NewsCreateInput } from './news.dto';
import type {
  NewsImageInput,
  NewsItemPatch,
  NewsItemRow,
  NewsRepository,
  NewNewsItem,
} from './news.repository';
import { NEWS_AUDIT_ACTIONS, NewsService } from './news.service';

/**
 * The staff news service, against an in-memory table. The fake transaction
 * snapshots the table (and the pictures) and restores them on a throw, so the
 * audit-atomicity case proves the write is undone.
 */

type MutableNews = { -readonly [K in keyof NewsItemRow]: NewsItemRow[K] };

const ACTOR: PolicySubject = { id: '11111111-1111-4111-8111-111111111111', role: Role.ADMIN };
const CONTEXT: AccessPolicyContext = { requestId: 'req-news', ip: '203.0.113.9' };

const INPUT: NewsCreateInput = {
  publishedAt: new Date('2026-12-20T00:00:00.000Z'),
  titleFa: 'قهرمانی تیم KFA',
  summaryFa: 'خلاصه خبر.',
  bodyFa: 'متن کامل خبر.',
  titleEn: 'KFA team wins',
  summaryEn: null,
  bodyEn: 'The full story.',
  titleTr: null,
  summaryTr: null,
  bodyTr: null,
  titleAr: null,
  summaryAr: null,
  bodyAr: null,
};

interface Snapshot {
  readonly rows: MutableNews[];
  readonly images: [string, NewsImageInput][];
}

class FakeNews implements NewsRepository {
  readonly rows: MutableNews[] = [];
  readonly images = new Map<string, NewsImageInput>();

  private nextId = 0;

  async list(limit: number, cursor: string | undefined): Promise<NewsItemRow[]> {
    const ordered = [...this.rows].sort(
      (left, right) =>
        right.publishedAt.getTime() - left.publishedAt.getTime() ||
        right.createdAt.getTime() - left.createdAt.getTime() ||
        right.id.localeCompare(left.id),
    );
    const start = cursor === undefined ? 0 : ordered.findIndex((row) => row.id === cursor) + 1;

    return ordered.slice(start, start + limit);
  }

  async findById(newsId: string): Promise<NewsItemRow | null> {
    return this.rows.find((row) => row.id === newsId) ?? null;
  }

  async create(input: NewNewsItem, _tx: Prisma.TransactionClient): Promise<NewsItemRow> {
    const now = new Date(Date.UTC(2026, 11, 1, 0, 0, this.nextId));
    const row: MutableNews = {
      id: `77777777-7777-4777-8777-${String(this.nextId).padStart(12, '0')}`,
      createdAt: now,
      updatedAt: now,
      imageUpdatedAt: null,
      ...input,
    };

    this.nextId += 1;
    this.rows.push(row);

    return row;
  }

  async update(
    newsId: string,
    patch: NewsItemPatch,
    _tx: Prisma.TransactionClient,
  ): Promise<number> {
    const row = this.rows.find((item) => item.id === newsId);

    if (row === undefined) return 0;

    Object.assign(row, patch);

    return 1;
  }

  async delete(newsId: string, _tx: Prisma.TransactionClient): Promise<number> {
    const index = this.rows.findIndex((row) => row.id === newsId);

    if (index === -1) return 0;

    this.rows.splice(index, 1);
    this.images.delete(newsId);

    return 1;
  }

  async upsertImage(
    newsId: string,
    image: NewsImageInput,
    updatedById: string,
    _tx: Prisma.TransactionClient,
  ): Promise<number> {
    const row = this.rows.find((item) => item.id === newsId);

    if (row === undefined) return 0;

    this.images.set(newsId, image);
    row.imageUpdatedAt = new Date(row.updatedAt.getTime() + 1_000);
    row.updatedById = updatedById;

    return 1;
  }

  async deleteImage(
    newsId: string,
    updatedById: string,
    _tx: Prisma.TransactionClient,
  ): Promise<number> {
    const row = this.rows.find((item) => item.id === newsId);

    if (row === undefined) return 0;

    row.updatedById = updatedById;

    if (!this.images.delete(newsId)) return 0;

    row.imageUpdatedAt = null;

    return 1;
  }

  async findImageById(newsId: string) {
    const image = this.images.get(newsId);

    return image === undefined
      ? null
      : { ...image, bytes: Buffer.from(image.bytes), updatedAt: new Date() };
  }

  snapshot(): Snapshot {
    return { rows: structuredClone(this.rows), images: [...this.images.entries()] };
  }

  restore(snapshot: Snapshot): void {
    this.rows.splice(0, this.rows.length, ...snapshot.rows);
    this.images.clear();
    for (const [id, image] of snapshot.images) this.images.set(id, image);
  }
}

class FakeAudit {
  readonly records: { action: string; targetId: string | null; metadata: unknown }[] = [];

  fail = false;

  async record(input: AuditRecordInput) {
    if (this.fail) throw new Error('audit chain unavailable');

    this.records.push({
      action: input.action,
      targetId: input.targetId ?? null,
      metadata: input.metadata,
    });

    return undefined as never;
  }
}

function createService() {
  const repository = new FakeNews();
  const audit = new FakeAudit();
  const prisma = {
    $transaction: async <T>(run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> => {
      const snapshot = repository.snapshot();

      try {
        return await run({} as Prisma.TransactionClient);
      } catch (error) {
        repository.restore(snapshot);

        throw error;
      }
    },
  };
  const logger = { setContext: jest.fn(), warn: jest.fn() };
  const service = new NewsService(
    repository,
    audit as unknown as AuditService,
    prisma as unknown as PrismaService,
    logger as never,
  );

  return { service, repository, audit, logger };
}

describe('NewsService', () => {
  it('adds one item and writes one audit row in the same transaction', async () => {
    const { service, repository, audit } = createService();

    const created = await service.create(INPUT, ACTOR, CONTEXT);

    expect(created.titleFa).toBe(INPUT.titleFa);
    expect(created.createdById).toBe(ACTOR.id);
    expect(repository.rows).toHaveLength(1);
    expect(audit.records).toEqual([
      {
        action: NEWS_AUDIT_ACTIONS.CREATED,
        targetId: created.id,
        metadata: { newsId: created.id },
      },
    ]);
  });

  it('rolls the item back when its audit row cannot be written', async () => {
    const { service, repository, audit } = createService();

    audit.fail = true;

    await expect(service.create(INPUT, ACTOR, CONTEXT)).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(repository.rows).toEqual([]);
    expect(audit.records).toEqual([]);
  });

  it('records the changed column names and never their values', async () => {
    const { service, audit } = createService();

    const created = await service.create(INPUT, ACTOR, CONTEXT);
    const updated = await service.update(
      created.id,
      { titleEn: 'Secret headline', bodyAr: 'سر خبر' },
      ACTOR,
      CONTEXT,
    );

    expect(updated.titleEn).toBe('Secret headline');

    const recorded = JSON.stringify(audit.records[1]?.metadata);

    expect(recorded).toContain('titleEn');
    expect(recorded).toContain('bodyAr');
    expect(recorded).not.toContain('Secret headline');
    expect(audit.records[1]?.action).toBe(NEWS_AUDIT_ACTIONS.UPDATED);
  });

  it('answers 404 for an update, delete or read of a missing item', async () => {
    const { service, audit } = createService();

    await expect(service.update('missing', { titleEn: 'x' }, ACTOR, CONTEXT)).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.delete('missing', ACTOR, CONTEXT)).rejects.toThrow(NotFoundException);
    await expect(service.get('missing')).rejects.toThrow(NotFoundException);
    expect(audit.records).toEqual([]);
  });

  it('removes one item once and answers 404 the second time', async () => {
    const { service, repository, audit } = createService();

    const created = await service.create(INPUT, ACTOR, CONTEXT);

    await service.delete(created.id, ACTOR, CONTEXT);

    expect(repository.rows).toEqual([]);
    await expect(service.delete(created.id, ACTOR, CONTEXT)).rejects.toThrow(NotFoundException);
    expect(audit.records.map((row) => row.action)).toEqual([
      NEWS_AUDIT_ACTIONS.CREATED,
      NEWS_AUDIT_ACTIONS.DELETED,
    ]);
  });

  it('pages newest publishing day first with the cursor at the last row', async () => {
    const { service } = createService();

    for (const day of ['2026-01-10', '2026-03-10', '2026-02-10']) {
      await service.create(
        { ...INPUT, publishedAt: new Date(`${day}T00:00:00.000Z`) },
        ACTOR,
        CONTEXT,
      );
    }

    const first = await service.list(2);

    expect(first.items.map((row) => row.publishedAt.toISOString().slice(0, 10))).toEqual([
      '2026-03-10',
      '2026-02-10',
    ]);
    expect(first.nextCursor).toBe(first.items.at(-1)?.id);

    const second = await service.list(2, first.nextCursor ?? undefined);

    expect(second.items.map((row) => row.publishedAt.toISOString().slice(0, 10))).toEqual([
      '2026-01-10',
    ]);
    expect(second.nextCursor).toBeNull();
  });

  it('stores the picture digest and size, and drops it once', async () => {
    const { service, repository, audit } = createService();
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

    const created = await service.create(INPUT, ACTOR, CONTEXT);
    const withImage = await service.replaceImage(
      created.id,
      { bytes, contentType: 'image/jpeg' },
      ACTOR,
      CONTEXT,
    );

    expect(withImage.imageUpdatedAt).not.toBeNull();

    const stored = repository.images.get(created.id);

    expect(stored?.sizeBytes).toBe(bytes.length);
    expect(stored?.sha256).toMatch(/^[0-9a-f]{64}$/);

    const recorded = JSON.stringify(audit.records[1]);

    expect(audit.records[1]?.action).toBe(NEWS_AUDIT_ACTIONS.IMAGE_UPDATED);
    expect(recorded).toContain('"sizeBytes":7');

    const cleared = await service.clearImage(created.id, ACTOR, CONTEXT);

    expect(cleared.imageUpdatedAt).toBeNull();
    expect(repository.images.has(created.id)).toBe(false);

    // A second removal changes nothing and leaves no audit row.
    await service.clearImage(created.id, ACTOR, CONTEXT);

    expect(audit.records.map((row) => row.action)).toEqual([
      NEWS_AUDIT_ACTIONS.CREATED,
      NEWS_AUDIT_ACTIONS.IMAGE_UPDATED,
      NEWS_AUDIT_ACTIONS.IMAGE_REMOVED,
    ]);
  });

  it('answers 404 for a picture write on a missing item', async () => {
    const { service, audit } = createService();

    await expect(
      service.replaceImage(
        'missing',
        { bytes: Buffer.from([0xff, 0xd8, 0xff]), contentType: 'image/jpeg' },
        ACTOR,
        CONTEXT,
      ),
    ).rejects.toThrow(NotFoundException);
    await expect(service.clearImage('missing', ACTOR, CONTEXT)).rejects.toThrow(NotFoundException);
    await expect(service.image('missing')).resolves.toBeNull();
    expect(audit.records).toEqual([]);
  });
});
