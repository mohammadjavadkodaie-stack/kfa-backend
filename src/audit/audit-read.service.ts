import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { encodeAuditCursor, type AuditReadQuery } from './audit-read.dto';

/**
 * One row of the trail as the panel shows it: an allowlist that carries no IP
 * hash, no raw address and no chain internals. `metadata` is already redacted
 * when it was written, so it can be read back as-is.
 */
export interface AuditReadItem {
  readonly id: string;
  readonly createdAt: string;
  readonly actorId: string | null;
  readonly actorRole: string | null;
  readonly action: string;
  readonly targetType: string | null;
  readonly targetId: string | null;
  readonly requestId: string | null;
  readonly metadata: Prisma.JsonValue;
}

export interface AuditReadPage {
  readonly items: readonly AuditReadItem[];
  readonly nextCursor: string | null;
}

/**
 * Reads the append-only chain newest first.
 *
 * There is no write path here and there never will be: the table refuses UPDATE
 * and DELETE at the database, and this service only ever selects. The page is one
 * row longer than asked for, so `nextCursor` is a fact about the data rather than
 * a guess.
 */
@Injectable()
export class AuditReadService {
  constructor(private readonly prisma: PrismaService) {}

  async page(query: AuditReadQuery): Promise<AuditReadPage> {
    const { limit } = query;
    const where: Prisma.AuditLogWhereInput = {
      ...(query.action === undefined ? {} : { action: query.action }),
      ...(query.cursor === undefined
        ? {}
        : {
            OR: [
              { createdAt: { lt: query.cursor.createdAt } },
              { createdAt: query.cursor.createdAt, id: { lt: query.cursor.id } },
            ],
          }),
    };

    const rows = await this.prisma.auditLog.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: {
        id: true,
        createdAt: true,
        actorId: true,
        actorRole: true,
        action: true,
        targetType: true,
        targetId: true,
        requestId: true,
        metadata: true,
      },
    });

    const page = rows.slice(0, limit);
    const last = page[page.length - 1];

    return {
      items: page.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
      nextCursor:
        rows.length > limit && last !== undefined
          ? encodeAuditCursor(last.createdAt, last.id)
          : null,
    };
  }
}
