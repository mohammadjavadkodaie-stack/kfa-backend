import { randomUUID } from 'node:crypto';
import type {
  AppendMessageInput,
  ClaimOutcome,
  CloseOutcome,
  CreateThreadInput,
  InsertAttachmentInput,
  SupportPageQuery,
  SupportRepository,
} from '../support.repository';
import type {
  SupportAttachmentRecord,
  SupportContentType,
  SupportMessageRecord,
  SupportThreadRecord,
  SupportThreadStatus,
} from '../support.types';

/** Mutable twins of the read-only records, so an update is a field write. */
interface MutableThread {
  id: string;
  ownerUserId: string;
  subject: string;
  status: SupportThreadStatus;
  claimedByUserId: string | null;
  claimedAt: Date | null;
  createdAt: Date;
  lastMessageAt: Date;
  closedAt: Date | null;
  closedByUserId: string | null;
}

interface MutableMessage {
  id: string;
  threadId: string;
  authorUserId: string;
  authorRole: string;
  body: string;
  createdAt: Date;
}

interface MutableAttachment {
  id: string;
  threadId: string;
  messageId: string;
  uploadedByUserId: string;
  objectKey: string;
  contentType: SupportContentType;
  sizeBytes: number;
  sha256: string;
  keyId: string;
  wrappedDek: Buffer;
  iv: Buffer;
  authTag: Buffer;
  status: 'ACTIVE' | 'DELETED';
  createdAt: Date;
  deletedAt: Date | null;
}

/**
 * The support tables without PostgreSQL.
 *
 * It repeats the two rules the Prisma implementation pushes into SQL - the
 * newest-first order completed by the id, and a claim that only the first
 * caller can win - so a suite can prove the contract without a database. The
 * real atomicity is proved separately against PostgreSQL.
 */
export class InMemorySupportRepository implements SupportRepository {
  readonly threads: MutableThread[] = [];
  readonly messages: MutableMessage[] = [];
  readonly attachments: MutableAttachment[] = [];

  /** Set to throw from one call, to prove a failure path answers generically. */
  failInsertAttachmentWith: Error | null = null;

  /** Seeds one open thread with one message, for a suite that needs a starting point. */
  seedThread(input: {
    readonly ownerUserId: string;
    readonly subject?: string;
    readonly body?: string;
    readonly status?: SupportThreadStatus;
    readonly claimedByUserId?: string | null;
    readonly lastMessageAt?: Date;
    readonly authorRole?: string;
  }): { thread: MutableThread; message: MutableMessage } {
    const now = input.lastMessageAt ?? new Date();
    const thread: MutableThread = {
      id: randomUUID(),
      ownerUserId: input.ownerUserId,
      subject: input.subject ?? 'A question about my entry',
      status: input.status ?? 'OPEN',
      claimedByUserId: input.claimedByUserId ?? null,
      claimedAt: input.claimedByUserId == null ? null : now,
      createdAt: now,
      lastMessageAt: now,
      closedAt: input.status === 'CLOSED' ? now : null,
      closedByUserId: input.status === 'CLOSED' ? (input.claimedByUserId ?? null) : null,
    };
    const message: MutableMessage = {
      id: randomUUID(),
      threadId: thread.id,
      authorUserId: input.ownerUserId,
      authorRole: input.authorRole ?? 'USER',
      body: input.body ?? 'First message',
      createdAt: now,
    };

    this.threads.push(thread);
    this.messages.push(message);

    return { thread, message };
  }

  async createThread(
    input: CreateThreadInput,
  ): Promise<{ thread: SupportThreadRecord; message: SupportMessageRecord }> {
    const thread: MutableThread = {
      id: randomUUID(),
      ownerUserId: input.ownerUserId,
      subject: input.subject,
      status: 'OPEN',
      claimedByUserId: null,
      claimedAt: null,
      createdAt: input.now,
      lastMessageAt: input.now,
      closedAt: null,
      closedByUserId: null,
    };
    const message: MutableMessage = {
      id: randomUUID(),
      threadId: thread.id,
      authorUserId: input.ownerUserId,
      authorRole: input.authorRole,
      body: input.body,
      createdAt: input.now,
    };

    this.threads.push(thread);
    this.messages.push(message);

    return { thread: { ...thread }, message: { ...message } };
  }

  async findThread(threadId: string): Promise<SupportThreadRecord | null> {
    const row = this.threads.find((thread) => thread.id === threadId);

    return row === undefined ? null : { ...row };
  }

  async listForUser(ownerUserId: string, page: SupportPageQuery): Promise<SupportThreadRecord[]> {
    const rows = this.threads
      .filter((thread) => thread.ownerUserId === ownerUserId)
      .sort(newestFirst);

    return this.page(rows, page).map((thread) => ({ ...thread }));
  }

  async listForStaff(
    status: SupportThreadStatus | 'ALL',
    page: SupportPageQuery,
  ): Promise<SupportThreadRecord[]> {
    const rows = this.threads
      .filter((thread) => status === 'ALL' || thread.status === status)
      .sort(newestFirst);

    return this.page(rows, page).map((thread) => ({ ...thread }));
  }

  async claim(threadId: string, staffUserId: string, now: Date): Promise<ClaimOutcome> {
    const thread = this.threads.find((row) => row.id === threadId);

    if (thread === undefined) return 'missing';
    if (thread.claimedByUserId !== null) {
      return thread.claimedByUserId === staffUserId ? 'claimed' : 'held';
    }
    if (thread.status === 'CLOSED') return 'closed';

    thread.claimedByUserId = staffUserId;
    thread.claimedAt = now;

    return 'claimed';
  }

  async listMessages(threadId: string, page: SupportPageQuery): Promise<SupportMessageRecord[]> {
    const rows = this.messages
      .filter((message) => message.threadId === threadId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));

    return this.page(rows, page).map((message) => ({ ...message }));
  }

  async findMessage(messageId: string): Promise<SupportMessageRecord | null> {
    const row = this.messages.find((message) => message.id === messageId);

    return row === undefined ? null : { ...row };
  }

  async appendMessage(input: AppendMessageInput): Promise<SupportMessageRecord | null> {
    const thread = this.threads.find((row) => row.id === input.threadId);

    if (thread === undefined || thread.status !== 'OPEN') return null;

    const message: MutableMessage = {
      id: randomUUID(),
      threadId: input.threadId,
      authorUserId: input.authorUserId,
      authorRole: input.authorRole,
      body: input.body,
      createdAt: input.now,
    };

    this.messages.push(message);
    thread.lastMessageAt = input.now;

    return { ...message };
  }

  async close(threadId: string, staffUserId: string, now: Date): Promise<CloseOutcome> {
    const thread = this.threads.find((row) => row.id === threadId);

    if (thread === undefined) return 'missing';
    if (thread.status === 'CLOSED') return 'already_closed';

    thread.status = 'CLOSED';
    thread.closedAt = now;
    thread.closedByUserId = staffUserId;

    return 'closed';
  }

  async insertAttachment(input: InsertAttachmentInput): Promise<SupportAttachmentRecord> {
    if (this.failInsertAttachmentWith !== null) throw this.failInsertAttachmentWith;

    const row: MutableAttachment = {
      id: randomUUID(),
      ...input,
      status: 'ACTIVE',
      createdAt: new Date(),
      deletedAt: null,
    };

    this.attachments.push(row);

    return { ...row };
  }

  async findAttachment(attachmentId: string): Promise<SupportAttachmentRecord | null> {
    const row = this.attachments.find((attachment) => attachment.id === attachmentId);

    return row === undefined ? null : { ...row };
  }

  async listAttachments(threadId: string): Promise<SupportAttachmentRecord[]> {
    return this.attachments
      .filter((attachment) => attachment.threadId === threadId && attachment.status === 'ACTIVE')
      .slice()
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((attachment) => ({ ...attachment }));
  }

  async countAttachments(messageId: string): Promise<number> {
    return this.attachments.filter(
      (attachment) => attachment.messageId === messageId && attachment.status === 'ACTIVE',
    ).length;
  }

  async listExpired(cutoff: Date, limit: number): Promise<SupportThreadRecord[]> {
    return this.threads
      .filter((thread) => thread.lastMessageAt.getTime() < cutoff.getTime())
      .sort((a, b) => a.lastMessageAt.getTime() - b.lastMessageAt.getTime())
      .slice(0, limit)
      .map((thread) => ({ ...thread }));
  }

  /** Same semantics as Prisma's `cursor` + `skip 1`: one row more than asked. */
  private page<T extends { readonly id: string }>(rows: readonly T[], page: SupportPageQuery): T[] {
    if (page.cursor === undefined) return rows.slice(0, page.limit + 1);

    const after = rows.findIndex((row) => row.id === page.cursor);

    return after < 0 ? [] : rows.slice(after + 1, after + page.limit + 2);
  }
}

function newestFirst(a: MutableThread, b: MutableThread): number {
  return b.lastMessageAt.getTime() - a.lastMessageAt.getTime() || b.id.localeCompare(a.id);
}
