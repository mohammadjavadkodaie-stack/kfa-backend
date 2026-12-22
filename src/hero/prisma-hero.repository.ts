import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { PrismaService } from '../database/prisma.service';
import type { HeroSlidePatch } from './hero.dto';
import type {
  HeroImageRecord,
  HeroSlideInsert,
  HeroSlideRecord,
  HeroSlideRepository,
} from './hero.repository';

/** The columns a list read needs; the bytes of a picture are never among them. */
const SLIDE_FIELDS = {
  id: true,
  position: true,
  title: true,
  subtitle: true,
  ctaLabel: true,
  ctaHref: true,
  countdownAt: true,
  enabled: true,
  updatedAt: true,
  image: { select: { slideId: true } },
} as const;

type SlideRow = {
  id: string;
  position: number;
  title: string;
  subtitle: string | null;
  ctaLabel: string | null;
  ctaHref: string | null;
  countdownAt: Date | null;
  enabled: boolean;
  updatedAt: Date;
  image: { slideId: string } | null;
};

function toRecord(row: SlideRow): HeroSlideRecord {
  return {
    id: row.id,
    position: row.position,
    title: row.title,
    subtitle: row.subtitle,
    ctaLabel: row.ctaLabel,
    ctaHref: row.ctaHref,
    countdownAt: row.countdownAt,
    enabled: row.enabled,
    updatedAt: row.updatedAt,
    hasImage: row.image !== null,
  };
}

/** The Prisma-backed hero slide store. */
@Injectable()
export class PrismaHeroSlideRepository implements HeroSlideRepository {
  constructor(private readonly prisma: PrismaService) {}

  async list(tx?: Prisma.TransactionClient): Promise<HeroSlideRecord[]> {
    const client = tx ?? this.prisma;
    const rows = await client.heroSlide.findMany({
      select: SLIDE_FIELDS,
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    });

    return rows.map(toRecord);
  }

  async find(id: string, tx?: Prisma.TransactionClient): Promise<HeroSlideRecord | null> {
    const client = tx ?? this.prisma;
    const row = await client.heroSlide.findUnique({ where: { id }, select: SLIDE_FIELDS });

    return row === null ? null : toRecord(row);
  }

  count(tx?: Prisma.TransactionClient): Promise<number> {
    return (tx ?? this.prisma).heroSlide.count();
  }

  async nextPosition(tx?: Prisma.TransactionClient): Promise<number> {
    const client = tx ?? this.prisma;
    const last = await client.heroSlide.findFirst({
      select: { position: true },
      orderBy: { position: 'desc' },
    });

    return last === null ? 0 : last.position + 1;
  }

  async insert(input: HeroSlideInsert, tx?: Prisma.TransactionClient): Promise<HeroSlideRecord> {
    const client = tx ?? this.prisma;
    const row = await client.heroSlide.create({ data: { ...input }, select: SLIDE_FIELDS });

    return toRecord(row);
  }

  async update(
    id: string,
    patch: HeroSlidePatch,
    tx?: Prisma.TransactionClient,
  ): Promise<HeroSlideRecord> {
    const client = tx ?? this.prisma;
    const row = await client.heroSlide.update({
      where: { id },
      data: { ...patch },
      select: SLIDE_FIELDS,
    });

    return toRecord(row);
  }

  async remove(id: string, tx?: Prisma.TransactionClient): Promise<void> {
    const client = tx ?? this.prisma;

    await client.heroSlide.delete({ where: { id } });
  }

  async setPositions(ids: readonly string[], tx?: Prisma.TransactionClient): Promise<void> {
    const client = tx ?? this.prisma;

    // One statement per slide inside the caller's transaction: the order is
    // written completely or not at all, so two rows never share a position.
    for (const [index, id] of ids.entries()) {
      await client.heroSlide.update({ where: { id }, data: { position: index } });
    }
  }

  async putImage(
    id: string,
    image: { bytes: Buffer; contentType: string; sha256: string },
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const client = tx ?? this.prisma;
    const data = {
      bytes: new Uint8Array(image.bytes),
      contentType: image.contentType,
      sizeBytes: image.bytes.length,
      sha256: image.sha256,
    };

    await client.heroSlideImage.upsert({
      where: { slideId: id },
      create: { slideId: id, ...data },
      update: data,
    });
  }

  async removeImage(id: string, tx?: Prisma.TransactionClient): Promise<void> {
    const client = tx ?? this.prisma;

    // Deleting a missing row is not an error: the intent is already satisfied.
    await client.heroSlideImage.deleteMany({ where: { slideId: id } });
  }

  async readImage(id: string): Promise<HeroImageRecord | null> {
    const row = await this.prisma.heroSlideImage.findUnique({
      where: { slideId: id },
      select: { bytes: true, contentType: true, sizeBytes: true, sha256: true, updatedAt: true },
    });

    return row === null ? null : { ...row, bytes: Buffer.from(row.bytes) };
  }
}
