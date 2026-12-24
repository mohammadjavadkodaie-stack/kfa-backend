import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { PolicySubject } from '../auth/policy/access-policy';
import type { AccessPolicyContext } from '../auth/policy/access-policy.service';
import { PrismaService } from '../database/prisma.service';
import { DEFAULT_ARCHIVE_PAGE_SIZE, MAX_ARCHIVE_PAGE_SIZE } from './archive.dto';
import type { ArchiveVideoInput, ArchiveVideoPatchInput } from './archive.dto';
import {
  ARCHIVE_REPOSITORY,
  type ArchiveVideoRepository,
  type ArchiveVideoRow,
} from './archive.repository';

/** The closed set of audit actions this feature writes. */
export const ARCHIVE_AUDIT_ACTIONS = {
  CREATED: 'archive.created',
  UPDATED: 'archive.updated',
  DELETED: 'archive.deleted',
} as const;

/** The audit target of an archive route. */
const ARCHIVE_TARGET_TYPE = 'archive_video';

/** One page of the archive list. */
export interface ArchivePage {
  readonly items: readonly ArchiveVideoRow[];
  readonly nextCursor: string | null;
}

/**
 * Staff-side archive: add, correct, remove, list and read past broadcasts.
 *
 * Each write and its audit row share one transaction, like every other staff
 * write: a row whose actor was not recorded must not exist, so a failing audit
 * rolls the write back and answers 503. A video can be filed once - the unique
 * `videoId` is what stops the same bout from appearing twice - and a second
 * attempt is the generic 409.
 */
@Injectable()
export class ArchiveService {
  constructor(
    @Inject(ARCHIVE_REPOSITORY) private readonly repository: ArchiveVideoRepository,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(ArchiveService.name);
  }

  /** Adds one video and writes its audit row in the same transaction. */
  async create(
    input: ArchiveVideoInput,
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<ArchiveVideoRow> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        if ((await this.repository.findByVideoId(input.videoId, tx)) !== null) {
          throw new ConflictException();
        }

        const row = await this.repository.create(
          { ...input, createdById: actor.id, updatedById: actor.id },
          tx,
        );

        await this.record(ARCHIVE_AUDIT_ACTIONS.CREATED, actor, row.id, context, tx, {
          archiveId: row.id,
        });

        return row;
      });
    } catch (error) {
      throw this.mapWriteError(error);
    }
  }

  /**
   * Corrects one row. The audit records which fields changed, never their
   * values: the values already sit in the row.
   */
  async update(
    archiveId: string,
    input: ArchiveVideoPatchInput,
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<ArchiveVideoRow> {
    const patch = { ...input, updatedById: actor.id };
    const fields = Object.keys(input);

    try {
      const row = await this.prisma.$transaction(async (tx) => {
        if (input.videoId !== undefined) {
          const taken = await this.repository.findByVideoId(input.videoId, tx);

          if (taken !== null && taken.id !== archiveId) throw new ConflictException();
        }

        const changed = await this.repository.update(archiveId, patch, tx);

        if (changed === 0) return null;

        await this.record(ARCHIVE_AUDIT_ACTIONS.UPDATED, actor, archiveId, context, tx, {
          archiveId,
          fields,
        });

        return this.repository.findById(archiveId, tx);
      });

      if (row === null) throw new NotFoundException();

      return row;
    } catch (error) {
      throw this.mapWriteError(error);
    }
  }

  /** Removes one row; a repeated delete is the same generic 404. */
  async delete(
    archiveId: string,
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<void> {
    try {
      const removed = await this.prisma.$transaction(async (tx) => {
        const changed = await this.repository.delete(archiveId, tx);

        if (changed === 0) return false;

        await this.record(ARCHIVE_AUDIT_ACTIONS.DELETED, actor, archiveId, context, tx, {
          archiveId,
        });

        return true;
      });

      if (!removed) throw new NotFoundException();
    } catch (error) {
      throw this.mapWriteError(error);
    }
  }

  /** Newest event first, one page. */
  async list(limit?: number, cursor?: string): Promise<ArchivePage> {
    const capped = Math.min(limit ?? DEFAULT_ARCHIVE_PAGE_SIZE, MAX_ARCHIVE_PAGE_SIZE);
    const rows = await this.repository.list(capped + 1, cursor);

    if (rows.length <= capped) return { items: rows, nextCursor: null };

    const items = rows.slice(0, capped);
    const last = items.at(-1);

    return { items, nextCursor: last === undefined ? null : last.id };
  }

  /** One row by id; a missing one is the generic 404. */
  async get(archiveId: string): Promise<ArchiveVideoRow> {
    const row = await this.repository.findById(archiveId);

    if (row === null) throw new NotFoundException();

    return row;
  }

  /** One audit row, inside the caller's transaction. */
  private async record(
    action: string,
    actor: PolicySubject,
    archiveId: string,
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
          targetType: ARCHIVE_TARGET_TYPE,
          targetId: archiveId,
          requestId: context.requestId,
          ip: context.ip,
          metadata,
        },
        tx,
      );
    } catch {
      this.logger.warn({ requestId: context.requestId, action }, 'staff archive audit failed');

      throw new ServiceUnavailableException();
    }
  }

  /** The only write race worth naming is the unique video id; anything else is 500. */
  private mapWriteError(error: unknown): unknown {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      this.logger.warn({}, 'duplicate archive video');

      return new ConflictException();
    }

    return error;
  }
}
