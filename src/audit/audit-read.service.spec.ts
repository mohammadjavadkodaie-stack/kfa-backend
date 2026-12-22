import type { PrismaService } from '../database/prisma.service';
import { encodeAuditCursor } from './audit-read.dto';
import { AuditReadService } from './audit-read.service';

const ID = '11111111-1111-4111-8111-111111111111';
const AT = new Date('2026-12-04T10:00:00.000Z');

interface Row {
  readonly id: string;
  readonly createdAt: Date;
  readonly actorId: string | null;
  readonly actorRole: string | null;
  readonly action: string;
  readonly targetType: string | null;
  readonly targetId: string | null;
  readonly requestId: string | null;
  readonly metadata: Record<string, unknown>;
}

function row(index: number): Row {
  return {
    id: `0000000${index}-1111-4111-8111-111111111111`,
    createdAt: new Date(AT.getTime() - index * 1_000),
    actorId: null,
    actorRole: 'ADMIN',
    action: 'admin.admin.grant',
    targetType: 'user',
    targetId: null,
    requestId: null,
    metadata: {},
  };
}

class FakeAuditLog {
  readonly calls: { where: unknown; orderBy: unknown; take: number }[] = [];
  rows: Row[] = [];

  readonly auditLog = {
    findMany: async (args: { where: unknown; orderBy: unknown; take: number }) => {
      this.calls.push(args);

      return this.rows.slice(0, args.take);
    },
  };
}

function build(rows: Row[]) {
  const prisma = new FakeAuditLog();
  prisma.rows = rows;
  const service = new AuditReadService(prisma as unknown as PrismaService);

  return { service, prisma };
}

describe('AuditReadService', () => {
  it('asks for one row more than the page and reports the cursor', async () => {
    const { service, prisma } = build([row(0), row(1), row(2)]);

    const page = await service.page({ limit: 2 });

    expect(prisma.calls[0]).toMatchObject({
      take: 3,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    expect(page.items).toHaveLength(2);
    expect(page.items[0]?.createdAt).toBe(AT.toISOString());
    expect(page.nextCursor).toBe(encodeAuditCursor(row(1).createdAt, row(1).id));
  });

  it('reports no cursor when the page is the last one', async () => {
    const { service } = build([row(0), row(1)]);

    await expect(service.page({ limit: 2 })).resolves.toMatchObject({ nextCursor: null });
  });

  it('passes the action filter and the cursor through to the query', async () => {
    const { service, prisma } = build([row(0)]);
    const cursor = { createdAt: AT, id: ID };

    await service.page({ limit: 10, action: 'admin.admin.grant', cursor });

    expect(prisma.calls[0]?.where).toEqual({
      action: 'admin.admin.grant',
      OR: [{ createdAt: { lt: AT } }, { createdAt: AT, id: { lt: ID } }],
    });
  });

  it('never selects an ip hash or a chain internal', async () => {
    const { service, prisma } = build([row(0)]);

    await service.page({ limit: 10 });

    const select = (prisma.calls[0] as unknown as { select?: Record<string, boolean> }).select;

    // The query names every column it reads: no `ipHash`, no `hash`, no `prevHash`.
    expect(Object.keys(select ?? {}).sort()).toEqual([
      'action',
      'actorId',
      'actorRole',
      'createdAt',
      'id',
      'metadata',
      'requestId',
      'targetId',
      'targetType',
    ]);

    const item = (await service.page({ limit: 10 })).items[0];

    expect(Object.keys(item ?? {}).sort()).toEqual([
      'action',
      'actorId',
      'actorRole',
      'createdAt',
      'id',
      'metadata',
      'requestId',
      'targetId',
      'targetType',
    ]);
  });
});
