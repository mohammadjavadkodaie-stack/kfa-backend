import { ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuditRecordInput, AuditService } from '../audit/audit.service';
import type { PolicySubject } from '../auth/policy/access-policy';
import type { AccessPolicyContext } from '../auth/policy/access-policy.service';
import { Role } from '../auth/roles';
import type { PrismaService } from '../database/prisma.service';
import type {
  ArchiveVideoPatch,
  ArchiveVideoRepository,
  ArchiveVideoRow,
  NewArchiveVideo,
} from './archive.repository';
import { ARCHIVE_AUDIT_ACTIONS, ArchiveService } from './archive.service';

/**
 * The staff archive service, against an in-memory table. The fake transaction
 * snapshots the table and restores it on a throw, so the audit-atomicity case
 * proves the write is undone.
 */

type MutableArchive = { -readonly [K in keyof ArchiveVideoRow]: ArchiveVideoRow[K] };

const ACTOR: PolicySubject = { id: '11111111-1111-4111-8111-111111111111', role: Role.ADMIN };
const CONTEXT: AccessPolicyContext = { requestId: 'req-archive', ip: '203.0.113.9' };
const VIDEO_ID = 'dQw4w9WgXcQ';
const OTHER_VIDEO_ID = '9bZkp7q19f0';

const INPUT = {
  title: 'Final: KFA Championship 2026',
  description: 'The full final bout.',
  videoId: VIDEO_ID,
  eventDate: new Date('2026-05-04T00:00:00.000Z'),
};

class FakeArchive implements ArchiveVideoRepository {
  readonly rows: MutableArchive[] = [];

  private nextId = 0;

  async list(limit: number, cursor: string | undefined): Promise<ArchiveVideoRow[]> {
    const ordered = [...this.rows].sort(
      (left, right) =>
        right.eventDate.getTime() - left.eventDate.getTime() ||
        right.createdAt.getTime() - left.createdAt.getTime() ||
        right.id.localeCompare(left.id),
    );
    const start = cursor === undefined ? 0 : ordered.findIndex((row) => row.id === cursor) + 1;

    return ordered.slice(start, start + limit);
  }

  async findById(archiveId: string): Promise<ArchiveVideoRow | null> {
    return this.rows.find((row) => row.id === archiveId) ?? null;
  }

  async findByVideoId(videoId: string): Promise<ArchiveVideoRow | null> {
    return this.rows.find((row) => row.videoId === videoId) ?? null;
  }

  async create(input: NewArchiveVideo, _tx: Prisma.TransactionClient): Promise<ArchiveVideoRow> {
    const now = new Date(Date.UTC(2026, 11, 1, 0, 0, this.nextId));
    const row: MutableArchive = {
      id: `44444444-4444-4444-8444-${String(this.nextId).padStart(12, '0')}`,
      createdAt: now,
      updatedAt: now,
      ...input,
    };

    this.nextId += 1;
    this.rows.push(row);

    return row;
  }

  async update(
    archiveId: string,
    patch: ArchiveVideoPatch,
    _tx: Prisma.TransactionClient,
  ): Promise<number> {
    const row = this.rows.find((item) => item.id === archiveId);

    if (row === undefined) return 0;

    Object.assign(row, patch);

    return 1;
  }

  async delete(archiveId: string, _tx: Prisma.TransactionClient): Promise<number> {
    const index = this.rows.findIndex((row) => row.id === archiveId);

    if (index === -1) return 0;

    this.rows.splice(index, 1);

    return 1;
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
  const repository = new FakeArchive();
  const audit = new FakeAudit();
  const prisma = {
    $transaction: async <T>(run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> => {
      const snapshot = structuredClone(repository.rows);

      try {
        return await run({} as Prisma.TransactionClient);
      } catch (error) {
        repository.rows.splice(0, repository.rows.length, ...snapshot);

        throw error;
      }
    },
  };
  const logger = { setContext: jest.fn(), warn: jest.fn() };
  const service = new ArchiveService(
    repository,
    audit as unknown as AuditService,
    prisma as unknown as PrismaService,
    logger as never,
  );

  return { service, repository, audit, logger };
}

describe('ArchiveService', () => {
  it('adds one video and writes one audit row in the same transaction', async () => {
    const { service, repository, audit } = createService();

    const created = await service.create(INPUT, ACTOR, CONTEXT);

    expect(created.videoId).toBe(VIDEO_ID);
    expect(created.createdById).toBe(ACTOR.id);
    expect(repository.rows).toHaveLength(1);
    expect(audit.records).toEqual([
      {
        action: ARCHIVE_AUDIT_ACTIONS.CREATED,
        targetId: created.id,
        metadata: { archiveId: created.id },
      },
    ]);
  });

  it('refuses the same video twice with the generic conflict', async () => {
    const { service, repository, audit } = createService();

    await service.create(INPUT, ACTOR, CONTEXT);
    await expect(service.create(INPUT, ACTOR, CONTEXT)).rejects.toThrow(ConflictException);
    expect(repository.rows).toHaveLength(1);
    expect(audit.records).toHaveLength(1);
  });

  it('maps a unique race to the same conflict', async () => {
    const { service, repository, logger } = createService();

    repository.create = async () => {
      throw new Prisma.PrismaClientKnownRequestError('unique constraint', {
        code: 'P2002',
        clientVersion: 'test',
      });
    };

    await expect(service.create(INPUT, ACTOR, CONTEXT)).rejects.toThrow(ConflictException);
    expect(logger.warn).toHaveBeenCalled();
  });

  it('rolls the row back when its audit row cannot be written', async () => {
    const { service, repository, audit } = createService();

    audit.fail = true;

    await expect(service.create(INPUT, ACTOR, CONTEXT)).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(repository.rows).toEqual([]);
    expect(audit.records).toEqual([]);
  });

  it('records the changed field names and never their values', async () => {
    const { service, audit } = createService();

    const created = await service.create(INPUT, ACTOR, CONTEXT);
    const updated = await service.update(
      created.id,
      { title: 'Final (corrected)', eventDate: new Date('2026-06-01T00:00:00.000Z') },
      ACTOR,
      CONTEXT,
    );

    expect(updated.title).toBe('Final (corrected)');

    const recorded = JSON.stringify(audit.records[1]?.metadata);

    expect(recorded).toContain('title');
    expect(recorded).toContain('eventDate');
    expect(recorded).not.toContain('Final (corrected)');
    expect(audit.records[1]?.action).toBe(ARCHIVE_AUDIT_ACTIONS.UPDATED);
  });

  it('refuses moving one row onto the video of another row', async () => {
    const { service } = createService();

    const first = await service.create(INPUT, ACTOR, CONTEXT);
    const second = await service.create({ ...INPUT, videoId: OTHER_VIDEO_ID }, ACTOR, CONTEXT);

    await expect(
      service.update(second.id, { videoId: first.videoId }, ACTOR, CONTEXT),
    ).rejects.toThrow(ConflictException);

    // Saving the row with its own video id is not a conflict.
    await expect(
      service.update(second.id, { videoId: second.videoId, title: 'Other card' }, ACTOR, CONTEXT),
    ).resolves.toMatchObject({ title: 'Other card' });
  });

  it('answers 404 for an update or delete of a row that does not exist', async () => {
    const { service, audit } = createService();

    await expect(service.update('missing', { title: 'x' }, ACTOR, CONTEXT)).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.delete('missing', ACTOR, CONTEXT)).rejects.toThrow(NotFoundException);
    expect(audit.records).toEqual([]);
  });

  it('removes one row once and answers 404 the second time', async () => {
    const { service, repository, audit } = createService();

    const created = await service.create(INPUT, ACTOR, CONTEXT);

    await service.delete(created.id, ACTOR, CONTEXT);

    expect(repository.rows).toEqual([]);
    await expect(service.delete(created.id, ACTOR, CONTEXT)).rejects.toThrow(NotFoundException);
    expect(audit.records.map((row) => row.action)).toEqual([
      ARCHIVE_AUDIT_ACTIONS.CREATED,
      ARCHIVE_AUDIT_ACTIONS.DELETED,
    ]);
  });

  it('pages newest event first with the cursor at the last row of the page', async () => {
    const { service } = createService();

    for (const [index, day] of ['2026-01-10', '2026-03-10', '2026-02-10'].entries()) {
      await service.create(
        {
          ...INPUT,
          videoId: `video00000${index}`,
          eventDate: new Date(`${day}T00:00:00.000Z`),
        },
        ACTOR,
        CONTEXT,
      );
    }

    const first = await service.list(2);

    expect(first.items.map((row) => row.eventDate.toISOString().slice(0, 10))).toEqual([
      '2026-03-10',
      '2026-02-10',
    ]);
    expect(first.nextCursor).toBe(first.items.at(-1)?.id);

    const second = await service.list(2, first.nextCursor ?? undefined);

    expect(second.items.map((row) => row.eventDate.toISOString().slice(0, 10))).toEqual([
      '2026-01-10',
    ]);
    expect(second.nextCursor).toBeNull();
  });

  it('answers 404 for a read of a row that does not exist', async () => {
    const { service } = createService();

    await expect(service.get('missing')).rejects.toThrow(NotFoundException);
  });
});
