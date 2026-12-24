import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import type {
  ArchiveVideoPatch,
  ArchiveVideoRepository,
  ArchiveVideoRow,
  NewArchiveVideo,
} from './archive.repository';

const ARCHIVE_FIELDS = {
  id: true,
  videoId: true,
  title: true,
  description: true,
  eventDate: true,
  createdById: true,
  updatedById: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ArchiveVideoSelect;

type ArchiveModel = Prisma.ArchiveVideoGetPayload<{ select: typeof ARCHIVE_FIELDS }>;

/**
 * The `archive_videos` table.
 *
 * The list is a keyset read ordered by the event day (newest first), then the
 * moment the row was filed, then the unique id - a total order, so two reads
 * agree on where a page ends.
 */
@Injectable()
export class PrismaArchiveVideoRepository implements ArchiveVideoRepository {
  constructor(private readonly prisma: PrismaService) {}

  async list(limit: number, cursor: string | undefined): Promise<ArchiveVideoRow[]> {
    const rows: ArchiveModel[] = await this.prisma.archiveVideo.findMany({
      orderBy: [{ eventDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(cursor === undefined ? {} : { cursor: { id: cursor }, skip: 1 }),
      select: ARCHIVE_FIELDS,
    });

    return rows;
  }

  async findById(
    archiveId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<ArchiveVideoRow | null> {
    const client = tx ?? this.prisma;

    return client.archiveVideo.findUnique({ where: { id: archiveId }, select: ARCHIVE_FIELDS });
  }

  async findByVideoId(
    videoId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<ArchiveVideoRow | null> {
    const client = tx ?? this.prisma;

    return client.archiveVideo.findUnique({ where: { videoId }, select: ARCHIVE_FIELDS });
  }

  async create(input: NewArchiveVideo, tx: Prisma.TransactionClient): Promise<ArchiveVideoRow> {
    return tx.archiveVideo.create({ data: input, select: ARCHIVE_FIELDS });
  }

  async update(
    archiveId: string,
    patch: ArchiveVideoPatch,
    tx: Prisma.TransactionClient,
  ): Promise<number> {
    const result = await tx.archiveVideo.updateMany({ where: { id: archiveId }, data: patch });

    return result.count;
  }

  async delete(archiveId: string, tx: Prisma.TransactionClient): Promise<number> {
    const result = await tx.archiveVideo.deleteMany({ where: { id: archiveId } });

    return result.count;
  }
}
