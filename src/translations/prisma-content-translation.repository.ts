import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { PrismaService } from '../database/prisma.service';
import type { OtherLanguage } from './translations.constants';
import type {
  ContentTranslationRepository,
  ContentTranslationRow,
} from './translations.repository';

/** What one stored text object may hold; anything else in the column is ignored. */
function textsOf(value: Prisma.JsonValue): Record<string, string> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {};

  const texts: Record<string, string> = {};

  for (const [field, text] of Object.entries(value)) {
    if (typeof text === 'string') texts[field] = text;
  }

  return texts;
}

/** The Prisma side of `content_translations` (stage 33). */
@Injectable()
export class PrismaContentTranslationRepository implements ContentTranslationRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findForEntity(entityType: string, entityId: string): Promise<ContentTranslationRow[]> {
    const rows = await this.prisma.contentTranslation.findMany({
      where: { entityType, entityId },
      select: {
        entityType: true,
        entityId: true,
        locale: true,
        texts: true,
        updatedById: true,
        updatedAt: true,
      },
      orderBy: { locale: 'asc' },
    });

    return rows.map((row) => ({
      entityType: row.entityType,
      entityId: row.entityId,
      locale: row.locale as OtherLanguage,
      texts: textsOf(row.texts),
      updatedById: row.updatedById,
      updatedAt: row.updatedAt,
    }));
  }

  async listForEntities(
    entityType: string,
    entityIds: readonly string[],
    locale: OtherLanguage,
  ): Promise<ContentTranslationRow[]> {
    if (entityIds.length === 0) return [];

    const rows = await this.prisma.contentTranslation.findMany({
      where: { entityType, entityId: { in: [...entityIds] }, locale },
      select: {
        entityType: true,
        entityId: true,
        locale: true,
        texts: true,
        updatedById: true,
        updatedAt: true,
      },
    });

    return rows.map((row) => ({
      entityType: row.entityType,
      entityId: row.entityId,
      locale: row.locale as OtherLanguage,
      texts: textsOf(row.texts),
      updatedById: row.updatedById,
      updatedAt: row.updatedAt,
    }));
  }

  async replaceForEntity(
    entityType: string,
    entityId: string,
    rows: readonly { readonly locale: OtherLanguage; readonly texts: Record<string, string> }[],
    updatedById: string | null,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const run = async (client: Prisma.TransactionClient): Promise<void> => {
      await client.contentTranslation.deleteMany({ where: { entityType, entityId } });

      for (const row of rows) {
        await client.contentTranslation.create({
          data: {
            entityType,
            entityId,
            locale: row.locale,
            texts: row.texts,
            updatedById,
          },
        });
      }
    };

    if (tx !== undefined) {
      await run(tx);
      return;
    }

    await this.prisma.$transaction(run);
  }
}
