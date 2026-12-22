import { Injectable } from '@nestjs/common';
import {
  Role as PrismaRole,
  type SupportAttachment,
  type SupportMessage,
  type SupportThread,
} from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import type {
  AppendMessageInput,
  ClaimOutcome,
  CloseOutcome,
  CreateThreadInput,
  InsertAttachmentInput,
  SupportPageQuery,
  SupportRepository,
} from './support.repository';
import type {
  SupportAttachmentRecord,
  SupportContentType,
  SupportMessageRecord,
  SupportThreadRecord,
  SupportThreadStatus,
} from './support.types';

function toThread(row: SupportThread): SupportThreadRecord {
  return {
    id: row.id,
    ownerUserId: row.ownerUserId,
    subject: row.subject,
    status: row.status,
    claimedByUserId: row.claimedByUserId,
    claimedAt: row.claimedAt,
    createdAt: row.createdAt,
    lastMessageAt: row.lastMessageAt,
    closedAt: row.closedAt,
    closedByUserId: row.closedByUserId,
  };
}

function toMessage(row: SupportMessage): SupportMessageRecord {
  return {
    id: row.id,
    threadId: row.threadId,
    authorUserId: row.authorUserId,
    authorRole: row.authorRole,
    body: row.body,
    createdAt: row.createdAt,
  };
}

function toAttachment(row: SupportAttachment): SupportAttachmentRecord {
  return {
    id: row.id,
    threadId: row.threadId,
    messageId: row.messageId,
    uploadedByUserId: row.uploadedByUserId,
    objectKey: row.objectKey,
    contentType: row.contentType as SupportContentType,
    sizeBytes: row.sizeBytes,
    sha256: row.sha256,
    keyId: row.keyId,
    wrappedDek: Buffer.from(row.wrappedDek),
    iv: Buffer.from(row.iv),
    authTag: Buffer.from(row.authTag),
    status: row.status,
    createdAt: row.createdAt,
    deletedAt: row.deletedAt,
  };
}

/** Newest activity first, completed by the unique id so a page never repeats. */
const NEWEST_FIRST = [{ lastMessageAt: 'desc' as const }, { id: 'desc' as const }];

const NEWEST_MESSAGE_FIRST = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];

@Injectable()
export class PrismaSupportRepository implements SupportRepository {
  constructor(private readonly prisma: PrismaService) {}

  async createThread(
    input: CreateThreadInput,
  ): Promise<{ thread: SupportThreadRecord; message: SupportMessageRecord }> {
    return this.prisma.$transaction(
      async (tx) => {
        const thread = await tx.supportThread.create({
          data: {
            ownerUserId: input.ownerUserId,
            subject: input.subject,
            lastMessageAt: input.now,
          },
        });
        const message = await tx.supportMessage.create({
          data: {
            threadId: thread.id,
            authorUserId: input.ownerUserId,
            authorRole: input.authorRole as PrismaRole,
            body: input.body,
            createdAt: input.now,
          },
        });

        return { thread: toThread(thread), message: toMessage(message) };
      },
      { maxWait: 5_000, timeout: 10_000 },
    );
  }

  async findThread(threadId: string): Promise<SupportThreadRecord | null> {
    const row = await this.prisma.supportThread.findUnique({ where: { id: threadId } });

    return row === null ? null : toThread(row);
  }

  async listForUser(ownerUserId: string, page: SupportPageQuery): Promise<SupportThreadRecord[]> {
    const rows = await this.prisma.supportThread.findMany({
      where: { ownerUserId },
      orderBy: NEWEST_FIRST,
      take: page.limit + 1,
      ...(page.cursor === undefined ? {} : { cursor: { id: page.cursor }, skip: 1 }),
    });

    return rows.map(toThread);
  }

  async listForStaff(
    status: SupportThreadStatus | 'ALL',
    page: SupportPageQuery,
  ): Promise<SupportThreadRecord[]> {
    const rows = await this.prisma.supportThread.findMany({
      ...(status === 'ALL' ? {} : { where: { status } }),
      orderBy: NEWEST_FIRST,
      take: page.limit + 1,
      ...(page.cursor === undefined ? {} : { cursor: { id: page.cursor }, skip: 1 }),
    });

    return rows.map(toThread);
  }

  /**
   * The claim.
   *
   * The fast path answers a thread that is already held or closed without a
   * write. Otherwise the decision is one conditional UPDATE: `claimed_by_user_id
   * IS NULL AND status = 'OPEN'`. PostgreSQL serialises the two concurrent
   * statements, so exactly one of them changes a row; the loser re-reads and
   * learns who holds it.
   */
  async claim(threadId: string, staffUserId: string, now: Date): Promise<ClaimOutcome> {
    const before = await this.prisma.supportThread.findUnique({
      where: { id: threadId },
      select: { status: true, claimedByUserId: true },
    });

    if (before === null) return 'missing';
    if (before.claimedByUserId !== null) {
      return before.claimedByUserId === staffUserId ? 'claimed' : 'held';
    }
    if (before.status === 'CLOSED') return 'closed';

    const updated = await this.prisma.supportThread.updateMany({
      where: { id: threadId, status: 'OPEN', claimedByUserId: null },
      data: { claimedByUserId: staffUserId, claimedAt: now },
    });

    if (updated.count === 1) return 'claimed';

    const after = await this.prisma.supportThread.findUnique({
      where: { id: threadId },
      select: { status: true, claimedByUserId: true },
    });

    if (after === null) return 'missing';
    if (after.claimedByUserId === staffUserId) return 'claimed';
    if (after.claimedByUserId === null) return after.status === 'CLOSED' ? 'closed' : 'held';

    return 'held';
  }

  async listMessages(threadId: string, page: SupportPageQuery): Promise<SupportMessageRecord[]> {
    const rows = await this.prisma.supportMessage.findMany({
      where: { threadId },
      orderBy: NEWEST_MESSAGE_FIRST,
      take: page.limit + 1,
      ...(page.cursor === undefined ? {} : { cursor: { id: page.cursor }, skip: 1 }),
    });

    return rows.map(toMessage);
  }

  async findMessage(messageId: string): Promise<SupportMessageRecord | null> {
    const row = await this.prisma.supportMessage.findUnique({ where: { id: messageId } });

    return row === null ? null : toMessage(row);
  }

  async appendMessage(input: AppendMessageInput): Promise<SupportMessageRecord | null> {
    return this.prisma.$transaction(
      async (tx) => {
        // The activity stamp and the open check are one statement, so a message
        // cannot slip into a thread that was closed a moment earlier.
        const open = await tx.supportThread.updateMany({
          where: { id: input.threadId, status: 'OPEN' },
          data: { lastMessageAt: input.now },
        });

        if (open.count !== 1) return null;

        const row = await tx.supportMessage.create({
          data: {
            threadId: input.threadId,
            authorUserId: input.authorUserId,
            authorRole: input.authorRole as PrismaRole,
            body: input.body,
            createdAt: input.now,
          },
        });

        return toMessage(row);
      },
      { maxWait: 5_000, timeout: 10_000 },
    );
  }

  async close(threadId: string, staffUserId: string, now: Date): Promise<CloseOutcome> {
    const updated = await this.prisma.supportThread.updateMany({
      where: { id: threadId, status: 'OPEN' },
      data: { status: 'CLOSED', closedAt: now, closedByUserId: staffUserId },
    });

    if (updated.count === 1) return 'closed';

    const after = await this.prisma.supportThread.findUnique({
      where: { id: threadId },
      select: { status: true },
    });

    if (after === null) return 'missing';

    return after.status === 'CLOSED' ? 'already_closed' : 'missing';
  }

  async insertAttachment(input: InsertAttachmentInput): Promise<SupportAttachmentRecord> {
    const row = await this.prisma.supportAttachment.create({
      data: {
        ...input,
        // `Bytes` columns take a plain Uint8Array, exactly like the identity
        // document repository; the copy also keeps the caller's buffer private.
        wrappedDek: new Uint8Array(input.wrappedDek),
        iv: new Uint8Array(input.iv),
        authTag: new Uint8Array(input.authTag),
      },
    });

    return toAttachment(row);
  }

  async findAttachment(attachmentId: string): Promise<SupportAttachmentRecord | null> {
    const row = await this.prisma.supportAttachment.findUnique({ where: { id: attachmentId } });

    return row === null ? null : toAttachment(row);
  }

  async listAttachments(threadId: string): Promise<SupportAttachmentRecord[]> {
    const rows = await this.prisma.supportAttachment.findMany({
      where: { threadId, status: 'ACTIVE' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

    return rows.map(toAttachment);
  }

  async countAttachments(messageId: string): Promise<number> {
    return this.prisma.supportAttachment.count({ where: { messageId, status: 'ACTIVE' } });
  }

  async listExpired(cutoff: Date, limit: number): Promise<SupportThreadRecord[]> {
    const rows = await this.prisma.supportThread.findMany({
      where: { lastMessageAt: { lt: cutoff } },
      orderBy: [{ lastMessageAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });

    return rows.map(toThread);
  }
}
