import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import type {
  KfaMemberPatch,
  KfaMemberPhotoInput,
  KfaMemberPhotoRow,
  KfaMemberRow,
  MemberRepository,
  NewKfaMember,
} from './member.repository';

const MEMBER_FIELDS = {
  id: true,
  fullName: true,
  position: true,
  roleFa: true,
  roleEn: true,
  roleTr: true,
  roleAr: true,
  bioFa: true,
  bioEn: true,
  bioTr: true,
  bioAr: true,
  createdById: true,
  updatedById: true,
  createdAt: true,
  updatedAt: true,
  photo: { select: { updatedAt: true } },
} satisfies Prisma.KfaMemberSelect;

const MEMBER_PHOTO_FIELDS = {
  bytes: true,
  contentType: true,
  sizeBytes: true,
  sha256: true,
  updatedAt: true,
} as const;

type MemberModel = Prisma.KfaMemberGetPayload<{ select: typeof MEMBER_FIELDS }>;

/** Rebuilds the row so the relation key never leaves the repository. */
function toRow(model: MemberModel): KfaMemberRow {
  return {
    id: model.id,
    fullName: model.fullName,
    position: model.position,
    roleFa: model.roleFa,
    roleEn: model.roleEn,
    roleTr: model.roleTr,
    roleAr: model.roleAr,
    bioFa: model.bioFa,
    bioEn: model.bioEn,
    bioTr: model.bioTr,
    bioAr: model.bioAr,
    createdById: model.createdById,
    updatedById: model.updatedById,
    createdAt: model.createdAt,
    updatedAt: model.updatedAt,
    photoUpdatedAt: model.photo === null ? null : model.photo.updatedAt,
  };
}

/**
 * The `kfa_members` and `kfa_member_photos` tables.
 *
 * The list is a single read ordered by `position` (smaller first), then the
 * creation moment, then the unique id - a total order, so two reads agree.
 */
@Injectable()
export class PrismaMemberRepository implements MemberRepository {
  constructor(private readonly prisma: PrismaService) {}

  async list(limit: number): Promise<KfaMemberRow[]> {
    const rows: MemberModel[] = await this.prisma.kfaMember.findMany({
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      take: limit,
      select: MEMBER_FIELDS,
    });

    return rows.map(toRow);
  }

  async findById(memberId: string, tx?: Prisma.TransactionClient): Promise<KfaMemberRow | null> {
    const client = tx ?? this.prisma;
    const row: MemberModel | null = await client.kfaMember.findUnique({
      where: { id: memberId },
      select: MEMBER_FIELDS,
    });

    return row === null ? null : toRow(row);
  }

  async create(input: NewKfaMember, tx: Prisma.TransactionClient): Promise<KfaMemberRow> {
    const row: MemberModel = await tx.kfaMember.create({ data: input, select: MEMBER_FIELDS });

    return toRow(row);
  }

  async update(
    memberId: string,
    patch: KfaMemberPatch,
    tx: Prisma.TransactionClient,
  ): Promise<number> {
    const result = await tx.kfaMember.updateMany({ where: { id: memberId }, data: patch });

    return result.count;
  }

  async delete(memberId: string, tx: Prisma.TransactionClient): Promise<number> {
    const result = await tx.kfaMember.deleteMany({ where: { id: memberId } });

    return result.count;
  }

  async upsertPhoto(
    memberId: string,
    photo: KfaMemberPhotoInput,
    updatedById: string,
    tx: Prisma.TransactionClient,
  ): Promise<number> {
    const changed = await this.touch(memberId, updatedById, tx);

    if (changed === 0) return 0;

    // A fresh `Uint8Array` is what the generated client types take for a Bytes column.
    const picture = {
      bytes: Uint8Array.from(photo.bytes),
      contentType: photo.contentType,
      sizeBytes: photo.sizeBytes,
      sha256: photo.sha256,
    };

    await tx.kfaMemberPhoto.upsert({
      where: { memberId },
      create: { memberId, ...picture },
      update: picture,
    });

    return 1;
  }

  async deletePhoto(
    memberId: string,
    updatedById: string,
    tx: Prisma.TransactionClient,
  ): Promise<number> {
    const changed = await this.touch(memberId, updatedById, tx);

    if (changed === 0) return 0;

    const removed = await tx.kfaMemberPhoto.deleteMany({ where: { memberId } });

    return removed.count;
  }

  async findPhotoById(memberId: string): Promise<KfaMemberPhotoRow | null> {
    const row = await this.prisma.kfaMemberPhoto.findUnique({
      where: { memberId },
      select: MEMBER_PHOTO_FIELDS,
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

  /** Bumps who touched the member (and, through `@updatedAt`, when); 0 means missing. */
  private async touch(
    memberId: string,
    updatedById: string,
    tx: Prisma.TransactionClient,
  ): Promise<number> {
    const result = await tx.kfaMember.updateMany({
      where: { id: memberId },
      data: { updatedById },
    });

    return result.count;
  }
}
