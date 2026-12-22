/**
 * Persistence boundary for support chat.
 *
 * Every operation names the caller's own rows by their verified id, so a route
 * cannot aim a query at somebody else's conversation. The one operation that is
 * deliberately not a read-then-write pair is `claim`: the atomic conditional
 * UPDATE lives in the implementation and is the whole point of the stage.
 */

import type {
  SupportAttachmentRecord,
  SupportContentType,
  SupportMessageRecord,
  SupportThreadRecord,
  SupportThreadStatus,
} from './support.types';

/** DI token so the Prisma implementation can be swapped in tests. */
export const SUPPORT_REPOSITORY = Symbol('SUPPORT_REPOSITORY');

/** One page of threads or messages: one more row than asked for comes back. */
export interface SupportPageQuery {
  readonly limit: number;
  readonly cursor?: string;
}

export interface CreateThreadInput {
  readonly ownerUserId: string;
  readonly subject: string;
  readonly authorRole: string;
  readonly body: string;
  readonly now: Date;
}

export interface AppendMessageInput {
  readonly threadId: string;
  readonly authorUserId: string;
  readonly authorRole: string;
  readonly body: string;
  readonly now: Date;
}

export interface InsertAttachmentInput {
  readonly threadId: string;
  readonly messageId: string;
  readonly uploadedByUserId: string;
  readonly objectKey: string;
  readonly contentType: SupportContentType;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly keyId: string;
  readonly wrappedDek: Buffer;
  readonly iv: Buffer;
  readonly authTag: Buffer;
}

/** What an atomic claim attempt found. */
export type ClaimOutcome = 'claimed' | 'held' | 'closed' | 'missing';

/** What closing found. */
export type CloseOutcome = 'closed' | 'already_closed' | 'missing';

export interface SupportRepository {
  /** Writes the thread and its first message as one unit; the thread comes back. */
  createThread(input: CreateThreadInput): Promise<{
    readonly thread: SupportThreadRecord;
    readonly message: SupportMessageRecord;
  }>;
  findThread(threadId: string): Promise<SupportThreadRecord | null>;
  listForUser(ownerUserId: string, page: SupportPageQuery): Promise<SupportThreadRecord[]>;
  listForStaff(
    status: SupportThreadStatus | 'ALL',
    page: SupportPageQuery,
  ): Promise<SupportThreadRecord[]>;
  /**
   * The one atomic step of the feature: a conditional UPDATE that only the first
   * caller can win, so two admins opening the same thread at the same moment
   * cannot both become its handler.
   */
  claim(threadId: string, staffUserId: string, now: Date): Promise<ClaimOutcome>;
  listMessages(threadId: string, page: SupportPageQuery): Promise<SupportMessageRecord[]>;
  findMessage(messageId: string): Promise<SupportMessageRecord | null>;
  /**
   * Appends one message to an open thread and bumps its activity stamp in the
   * same transaction. `null` means the thread is closed or gone.
   */
  appendMessage(input: AppendMessageInput): Promise<SupportMessageRecord | null>;
  close(threadId: string, staffUserId: string, now: Date): Promise<CloseOutcome>;
  insertAttachment(input: InsertAttachmentInput): Promise<SupportAttachmentRecord>;
  findAttachment(attachmentId: string): Promise<SupportAttachmentRecord | null>;
  /** Active attachments of one conversation, oldest first. */
  listAttachments(threadId: string): Promise<SupportAttachmentRecord[]>;
  /** How many files one message already carries, so a message cannot be flooded. */
  countAttachments(messageId: string): Promise<number>;
  /** Threads whose last activity is older than the cutoff: the retention input. */
  listExpired(cutoff: Date, limit: number): Promise<SupportThreadRecord[]>;
}
