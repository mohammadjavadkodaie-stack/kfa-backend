import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AuditRecordInput, AuditService } from '../audit/audit.service';
import type { PolicySubject } from '../auth/policy/access-policy';
import type { AccessPolicyContext } from '../auth/policy/access-policy.service';
import { Role } from '../auth/roles';
import type { PrismaService } from '../database/prisma.service';
import type { MemberCreateInput } from './member.dto';
import type {
  KfaMemberPatch,
  KfaMemberPhotoInput,
  KfaMemberPhotoRow,
  KfaMemberRow,
  MemberRepository,
  NewKfaMember,
} from './member.repository';
import { MEMBER_AUDIT_ACTIONS, MembersService } from './members.service';

/**
 * The staff member service, against an in-memory table. The fake transaction
 * snapshots the table (and the portraits) and restores them on a throw, so the
 * audit-atomicity case proves the write is undone.
 */

type MutableMember = { -readonly [K in keyof KfaMemberRow]: KfaMemberRow[K] };

const ACTOR: PolicySubject = { id: '11111111-1111-4111-8111-111111111111', role: Role.ADMIN };
const CONTEXT: AccessPolicyContext = { requestId: 'req-members', ip: '203.0.113.9' };

const INPUT: MemberCreateInput = {
  fullName: 'Milat Rostami',
  position: 2,
  roleFa: 'نایب‌رئیس',
  roleEn: 'Vice President',
  roleTr: null,
  roleAr: null,
  bioFa: null,
  bioEn: null,
  bioTr: null,
  bioAr: null,
};

interface Snapshot {
  readonly rows: MutableMember[];
  readonly photos: [string, KfaMemberPhotoInput][];
}

class FakeMembers implements MemberRepository {
  readonly rows: MutableMember[] = [];
  readonly photos = new Map<string, KfaMemberPhotoInput>();

  private nextId = 0;

  async list(limit: number): Promise<KfaMemberRow[]> {
    const ordered = [...this.rows].sort(
      (left, right) =>
        left.position - right.position || left.createdAt.getTime() - right.createdAt.getTime(),
    );

    return ordered.slice(0, limit);
  }

  async findById(memberId: string): Promise<KfaMemberRow | null> {
    return this.rows.find((row) => row.id === memberId) ?? null;
  }

  async create(input: NewKfaMember, _tx: Prisma.TransactionClient): Promise<KfaMemberRow> {
    const now = new Date(Date.UTC(2026, 11, 25, 0, 0, this.nextId));
    const row: MutableMember = {
      id: `77777777-7777-4777-8777-${String(this.nextId).padStart(12, '0')}`,
      createdAt: now,
      updatedAt: now,
      photoUpdatedAt: null,
      ...input,
    };

    this.nextId += 1;
    this.rows.push(row);

    return row;
  }

  async update(
    memberId: string,
    patch: KfaMemberPatch,
    _tx: Prisma.TransactionClient,
  ): Promise<number> {
    const row = this.rows.find((item) => item.id === memberId);

    if (row === undefined) return 0;

    Object.assign(row, patch);

    return 1;
  }

  async delete(memberId: string, _tx: Prisma.TransactionClient): Promise<number> {
    const index = this.rows.findIndex((row) => row.id === memberId);

    if (index === -1) return 0;

    this.rows.splice(index, 1);
    this.photos.delete(memberId);

    return 1;
  }

  async upsertPhoto(
    memberId: string,
    photo: KfaMemberPhotoInput,
    updatedById: string,
    _tx: Prisma.TransactionClient,
  ): Promise<number> {
    const row = this.rows.find((item) => item.id === memberId);

    if (row === undefined) return 0;

    this.photos.set(memberId, photo);
    row.photoUpdatedAt = new Date(row.updatedAt.getTime() + 1_000);
    row.updatedById = updatedById;

    return 1;
  }

  async deletePhoto(
    memberId: string,
    updatedById: string,
    _tx: Prisma.TransactionClient,
  ): Promise<number> {
    const row = this.rows.find((item) => item.id === memberId);

    if (row === undefined) return 0;

    row.updatedById = updatedById;

    if (!this.photos.delete(memberId)) return 0;

    row.photoUpdatedAt = null;

    return 1;
  }

  async findPhotoById(memberId: string): Promise<KfaMemberPhotoRow | null> {
    const photo = this.photos.get(memberId);

    return photo === undefined
      ? null
      : { ...photo, bytes: Buffer.from(photo.bytes), updatedAt: new Date() };
  }

  snapshot(): Snapshot {
    return { rows: structuredClone(this.rows), photos: [...this.photos.entries()] };
  }

  restore(snapshot: Snapshot): void {
    this.rows.splice(0, this.rows.length, ...snapshot.rows);
    this.photos.clear();
    for (const [id, photo] of snapshot.photos) this.photos.set(id, photo);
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
  const repository = new FakeMembers();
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
  const service = new MembersService(
    repository,
    audit as unknown as AuditService,
    prisma as unknown as PrismaService,
    logger as never,
  );

  return { service, repository, audit, logger };
}

describe('MembersService', () => {
  it('adds one member and writes one audit row in the same transaction', async () => {
    const { service, repository, audit } = createService();

    const created = await service.create(INPUT, ACTOR, CONTEXT);

    expect(created.fullName).toBe(INPUT.fullName);
    expect(created.createdById).toBe(ACTOR.id);
    expect(repository.rows).toHaveLength(1);
    expect(audit.records).toEqual([
      {
        action: MEMBER_AUDIT_ACTIONS.CREATED,
        targetId: created.id,
        metadata: { memberId: created.id },
      },
    ]);
  });

  it('rolls the member back when its audit row cannot be written', async () => {
    const { service, repository, audit } = createService();

    audit.fail = true;

    await expect(service.create(INPUT, ACTOR, CONTEXT)).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(repository.rows).toEqual([]);
    expect(audit.records).toEqual([]);
  });

  it('corrects one member, records the changed column names and answers with the row', async () => {
    const { service, audit } = createService();
    const created = await service.create(INPUT, ACTOR, CONTEXT);

    const updated = await service.update(created.id, { position: 3 }, ACTOR, CONTEXT);

    expect(updated.position).toBe(3);
    expect(updated.updatedById).toBe(ACTOR.id);
    expect(audit.records.at(-1)).toEqual({
      action: MEMBER_AUDIT_ACTIONS.UPDATED,
      targetId: created.id,
      metadata: { memberId: created.id, fields: ['position'] },
    });
  });

  it('answers 404 for a missing member on update, delete and both portrait writes', async () => {
    const { service } = createService();
    const missing = '88888888-8888-4888-8888-888888888888';
    const upload = { bytes: Buffer.from([0xff, 0xd8, 0xff]), contentType: 'image/jpeg' as const };

    await expect(service.update(missing, { position: 1 }, ACTOR, CONTEXT)).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.delete(missing, ACTOR, CONTEXT)).rejects.toThrow(NotFoundException);
    await expect(service.replacePhoto(missing, upload, ACTOR, CONTEXT)).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.clearPhoto(missing, ACTOR, CONTEXT)).rejects.toThrow(NotFoundException);
    await expect(service.get(missing)).rejects.toThrow(NotFoundException);
  });

  it('removes one member and leaves a second delete as the generic 404', async () => {
    const { service, repository, audit } = createService();
    const created = await service.create(INPUT, ACTOR, CONTEXT);

    await service.delete(created.id, ACTOR, CONTEXT);

    expect(repository.rows).toEqual([]);
    expect(audit.records.at(-1)).toEqual({
      action: MEMBER_AUDIT_ACTIONS.DELETED,
      targetId: created.id,
      metadata: { memberId: created.id },
    });
    await expect(service.delete(created.id, ACTOR, CONTEXT)).rejects.toThrow(NotFoundException);
  });

  it('stores a portrait, hashes its bytes and keeps the audit row', async () => {
    const { service, audit } = createService();
    const created = await service.create(INPUT, ACTOR, CONTEXT);
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]);

    const updated = await service.replacePhoto(
      created.id,
      { bytes, contentType: 'image/jpeg' },
      ACTOR,
      CONTEXT,
    );

    expect(updated.photoUpdatedAt).not.toBeNull();
    expect(audit.records.at(-1)).toMatchObject({
      action: MEMBER_AUDIT_ACTIONS.PHOTO_UPDATED,
      targetId: created.id,
      metadata: { memberId: created.id, contentType: 'image/jpeg', sizeBytes: bytes.length },
    });
    await expect(service.photo(created.id)).resolves.toMatchObject({
      bytes,
      contentType: 'image/jpeg',
      sizeBytes: bytes.length,
    });
  });

  it('drops a portrait and keeps the member', async () => {
    const { service, audit } = createService();
    const created = await service.create(INPUT, ACTOR, CONTEXT);
    await service.replacePhoto(
      created.id,
      { bytes: Buffer.from([0xff, 0xd8, 0xff]), contentType: 'image/jpeg' },
      ACTOR,
      CONTEXT,
    );

    const updated = await service.clearPhoto(created.id, ACTOR, CONTEXT);

    expect(updated.photoUpdatedAt).toBeNull();
    expect(audit.records.at(-1)).toEqual({
      action: MEMBER_AUDIT_ACTIONS.PHOTO_REMOVED,
      targetId: created.id,
      metadata: { memberId: created.id },
    });
    await expect(service.photo(created.id)).resolves.toBeNull();
  });

  it('lists the whole board in its printed order', async () => {
    const { service } = createService();
    await service.create({ ...INPUT, fullName: 'Second', position: 2 }, ACTOR, CONTEXT);
    await service.create({ ...INPUT, fullName: 'First', position: 1 }, ACTOR, CONTEXT);

    const rows = await service.list();

    expect(rows.map((row) => row.fullName)).toEqual(['First', 'Second']);
  });
});
