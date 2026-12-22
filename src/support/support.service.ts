import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AuditService } from '../audit/audit.service';
import type { PolicySubject } from '../auth/policy/access-policy';
import {
  SUPPORT_REPOSITORY,
  type SupportPageQuery,
  type SupportRepository,
} from './support.repository';
import { canCloseThread, canReadThread, canReplyToThread, isOwnershipRead } from './support-policy';
import { SUPPORT_NOTICES, type SupportNotices } from './support-notices';
import type {
  SupportAttachmentRecord,
  SupportMessageRecord,
  SupportThreadRecord,
} from './support.types';

/** One page of a caller's thread list, newest activity first. */
export const SUPPORT_THREAD_PAGE_SIZE = 20;

/** One page of a conversation. Older pages are walked with the cursor. */
export const SUPPORT_MESSAGE_PAGE_SIZE = 50;

/** How many files one message may carry; the upload route refuses the next one. */
export const SUPPORT_ATTACHMENTS_PER_MESSAGE = 3;

/** The accountable actions this module writes to the chain. */
export const SUPPORT_AUDIT_ACTIONS = {
  CLAIMED: 'support.thread_claimed',
  CLOSED: 'support.thread_closed',
  /** An owner - not the claimant - read a conversation. Supervision, audited. */
  OWNER_VIEWED: 'support.owner_viewed',
  /** An owner asked for a download link to an attachment. Supervision, audited. */
  OWNER_DOWNLOADED: 'support.owner_downloaded',
} as const;

const AUDIT_TARGET_TYPE = 'support_thread';

export interface SupportAttachmentView {
  readonly id: string;
  readonly contentType: string;
  readonly sizeBytes: number;
}

export interface SupportMessageView {
  readonly id: string;
  /** `caller` for the user who opened the thread, `staff` for every answer. */
  readonly author: 'caller' | 'staff';
  readonly body: string;
  readonly createdAt: string;
  readonly attachments: readonly SupportAttachmentView[];
}

export interface SupportThreadView {
  readonly id: string;
  readonly subject: string;
  readonly status: 'OPEN' | 'CLOSED';
  readonly createdAt: string;
  readonly lastMessageAt: string;
  readonly closedAt: string | null;
}

/** The staff view adds the claim state, and never the claimant's identity. */
export interface SupportStaffThreadView extends SupportThreadView {
  readonly claimed: boolean;
  readonly claimedByMe: boolean;
  readonly heldByOther: boolean;
}

export interface SupportThreadPage {
  readonly threads: readonly SupportThreadView[];
  readonly nextCursor: string | null;
}

export interface SupportConversation {
  readonly thread: SupportThreadView;
  readonly messages: readonly SupportMessageView[];
  /** The id to hand back as `before` for the previous page, or null. */
  readonly nextCursor: string | null;
}

export interface SupportStaffConversation extends Omit<SupportConversation, 'thread'> {
  readonly thread: SupportStaffThreadView;
}

export interface SupportOpenedThread {
  readonly thread: SupportThreadView;
  readonly messageId: string;
}

/**
 * Support chat, caller side and staff side.
 *
 * The rules live in `support-policy.ts` and the atomic claim in the repository;
 * this service only sequences them and shapes the answer. Two behaviours are
 * deliberate:
 *
 * - a thread that is not the caller's is answered exactly like a thread that
 *   does not exist (404), so the route is not an existence oracle;
 * - an owner's read of somebody else's conversation is written to the audit
 *   chain *before* a single message is returned, and a chain that cannot be
 *   written refuses the read instead of serving an unaccounted access.
 */
@Injectable()
export class SupportService {
  constructor(
    @Inject(SUPPORT_REPOSITORY) private readonly repository: SupportRepository,
    @Inject(SUPPORT_NOTICES) private readonly notices: SupportNotices,
    private readonly audit: AuditService,
    private readonly logger: PinoLogger,
  ) {}

  /** Opens a conversation with its first message and tells every staff account. */
  async open(
    actor: PolicySubject,
    input: { readonly subject: string; readonly body: string },
    requestId: string,
  ): Promise<SupportOpenedThread> {
    const created = await this.repository.createThread({
      ownerUserId: actor.id,
      subject: input.subject,
      authorRole: String(actor.role),
      body: input.body,
      now: new Date(),
    });

    await this.notices.threadOpened(actor.id, requestId);

    return { thread: toThreadView(created.thread), messageId: created.message.id };
  }

  async listMine(actor: PolicySubject, cursor?: string): Promise<SupportThreadPage> {
    const rows = await this.repository.listForUser(actor.id, page(cursor));

    return toThreadPage(rows);
  }

  async conversation(
    actor: PolicySubject,
    threadId: string,
    cursor?: string,
  ): Promise<SupportConversation> {
    const thread = await this.requireOwnThread(actor, threadId);
    const messages = await this.messagePage(thread, cursor);

    return { thread: toThreadView(thread), ...messages };
  }

  /** The caller answers in their own thread; a closed one refuses with 409. */
  async reply(actor: PolicySubject, threadId: string, body: string): Promise<SupportMessageView> {
    const thread = await this.requireOwnThread(actor, threadId);

    if (!canReplyToThread(actor, thread)) throw new ConflictException();

    return this.append(thread, actor, body);
  }

  // ---------------------------------------------------------------- staff side

  async listForStaff(
    status: 'OPEN' | 'CLOSED' | 'ALL',
    cursor?: string,
  ): Promise<{
    readonly threads: readonly SupportStaffThreadView[];
    readonly nextCursor: string | null;
  }> {
    const rows = await this.repository.listForStaff(status, page(cursor));
    const shown = rows.slice(0, SUPPORT_THREAD_PAGE_SIZE);
    const last = shown[shown.length - 1];

    return {
      threads: shown.map((thread) => toStaffThreadView(thread, null)),
      nextCursor: rows.length > shown.length && last !== undefined ? last.id : null,
    };
  }

  /**
   * Opening a thread *is* claiming it: an unclaimed, open thread is claimed by
   * the first staff member who looks at it, in one atomic step. A thread that is
   * already held is still readable - supervision is not blocked by the claim.
   */
  async staffConversation(
    actor: PolicySubject,
    threadId: string,
    requestId: string,
    cursor?: string,
  ): Promise<SupportStaffConversation> {
    const found = await this.requireReadableThread(actor, threadId);

    if (found.status === 'OPEN' && found.claimedByUserId === null) {
      const outcome = await this.repository.claim(threadId, actor.id, new Date());

      if (outcome === 'missing') throw new NotFoundException();

      if (outcome === 'claimed') {
        await this.record(SUPPORT_AUDIT_ACTIONS.CLAIMED, actor, threadId, requestId, {
          staffRole: String(actor.role),
        });
      }
    }

    const thread = (await this.repository.findThread(threadId)) ?? found;

    if (isOwnershipRead(actor, thread)) await this.recordOwnerRead(actor, thread, requestId);

    const messages = await this.messagePage(thread, cursor);

    return { thread: toStaffThreadView(thread, actor.id), ...messages };
  }

  /** The claimant and either owner may answer; another admin may not take over. */
  async staffReply(
    actor: PolicySubject,
    threadId: string,
    body: string,
    requestId: string,
  ): Promise<SupportMessageView> {
    const thread = await this.requireReadableThread(actor, threadId);

    if (!canReplyToThread(actor, thread)) {
      if (thread.status === 'CLOSED') throw new ConflictException();

      throw new ForbiddenException();
    }

    const message = await this.append(thread, actor, body);

    await this.notices.repliedToCaller(thread.ownerUserId, requestId);

    return message;
  }

  /** Closing is final and belongs to the claimant or an owner. */
  async staffClose(
    actor: PolicySubject,
    threadId: string,
    requestId: string,
  ): Promise<SupportStaffThreadView> {
    const thread = await this.requireReadableThread(actor, threadId);

    if (!canCloseThread(actor, thread)) {
      if (thread.status === 'CLOSED') throw new ConflictException();

      throw new ForbiddenException();
    }

    const outcome = await this.repository.close(threadId, actor.id, new Date());

    if (outcome === 'missing') throw new NotFoundException();
    if (outcome === 'already_closed') throw new ConflictException();

    await this.record(SUPPORT_AUDIT_ACTIONS.CLOSED, actor, threadId, requestId, {
      staffRole: String(actor.role),
    });

    const closed = await this.repository.findThread(threadId);

    if (closed === null) throw new NotFoundException();

    return toStaffThreadView(closed, actor.id);
  }

  /** One attachment of one message, for the link that serves its bytes. */
  async attachmentFor(
    actor: PolicySubject,
    attachmentId: string,
    requestId: string,
  ): Promise<{
    readonly attachment: SupportAttachmentRecord;
    readonly thread: SupportThreadRecord;
  }> {
    const attachment = await this.repository.findAttachment(attachmentId);

    if (attachment === null || attachment.status !== 'ACTIVE') throw new NotFoundException();

    const thread = await this.repository.findThread(attachment.threadId);

    if (thread === null) throw new NotFoundException();
    if (!canReadThread(actor, thread)) throw new NotFoundException();

    if (isOwnershipRead(actor, thread)) {
      try {
        await this.record(SUPPORT_AUDIT_ACTIONS.OWNER_DOWNLOADED, actor, thread.id, requestId, {
          attachmentId: attachment.id,
        });
      } catch {
        throw new ServiceUnavailableException();
      }
    }

    return { attachment, thread };
  }

  // ------------------------------------------------------------------ internals

  private async requireOwnThread(
    actor: PolicySubject,
    threadId: string,
  ): Promise<SupportThreadRecord> {
    const thread = await this.repository.findThread(threadId);

    if (thread === null || thread.ownerUserId !== actor.id) throw new NotFoundException();

    return thread;
  }

  private async requireReadableThread(
    actor: PolicySubject,
    threadId: string,
  ): Promise<SupportThreadRecord> {
    const thread = await this.repository.findThread(threadId);

    // Staff reach this only through the staff controller; the check is the
    // second line and answers like a missing thread.
    if (thread === null || !canReadThread(actor, thread)) throw new NotFoundException();

    return thread;
  }

  private async append(
    thread: SupportThreadRecord,
    actor: PolicySubject,
    body: string,
  ): Promise<SupportMessageView> {
    const saved = await this.repository.appendMessage({
      threadId: thread.id,
      authorUserId: actor.id,
      authorRole: String(actor.role),
      body,
      now: new Date(),
    });

    // The thread was closed between the read and the write.
    if (saved === null) throw new ConflictException();

    return toMessageView(saved, thread.ownerUserId, []);
  }

  private async messagePage(
    thread: SupportThreadRecord,
    cursor?: string,
  ): Promise<{ messages: readonly SupportMessageView[]; nextCursor: string | null }> {
    const rows = await this.repository.listMessages(thread.id, page(cursor));
    const shown = rows.slice(0, SUPPORT_MESSAGE_PAGE_SIZE);
    // The query is newest first; the page is read oldest first.
    const ordered = [...shown].reverse();
    const last = shown[shown.length - 1];
    const attachments = await this.repository.listAttachments(thread.id);

    return {
      messages: ordered.map((message) =>
        toMessageView(
          message,
          thread.ownerUserId,
          attachments.filter((attachment) => attachment.messageId === message.id),
        ),
      ),
      nextCursor: rows.length > shown.length && last !== undefined ? last.id : null,
    };
  }

  /**
   * An owner's read, written before the conversation is returned. Fail closed:
   * an access that cannot be accounted for is refused with a generic 503, the
   * same way a document view refuses a read it cannot record.
   */
  private async recordOwnerRead(
    actor: PolicySubject,
    thread: SupportThreadRecord,
    requestId: string,
  ): Promise<void> {
    try {
      await this.record(SUPPORT_AUDIT_ACTIONS.OWNER_VIEWED, actor, thread.id, requestId, {
        ownerRole: String(actor.role),
        status: thread.status,
      });
    } catch {
      throw new ServiceUnavailableException();
    }
  }

  /**
   * Writes one accountable row. Claim and close fail soft (the change already
   * happened and only a log line is lost), while an owner's read calls this
   * through `recordOwnerRead` and turns the same failure into a refusal.
   */
  private async record(
    action: string,
    actor: PolicySubject,
    threadId: string,
    requestId: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    const ownership =
      action === SUPPORT_AUDIT_ACTIONS.OWNER_VIEWED ||
      action === SUPPORT_AUDIT_ACTIONS.OWNER_DOWNLOADED;

    try {
      await this.audit.record({
        action,
        actorId: actor.id,
        actorRole: String(actor.role),
        requestId,
        targetType: AUDIT_TARGET_TYPE,
        targetId: threadId,
        metadata: { threadId, ...metadata },
      });
    } catch (error) {
      // An owner's access is refused when it cannot be recorded; a claim or a
      // close already happened and only loses its log line.
      if (ownership) throw error;

      this.logger.warn({ action, stage: 'audit' }, 'support action not recorded');
    }
  }
}

/** One fixed page plus the caller's cursor, which is an id and nothing else. */
function page(cursor?: string): SupportPageQuery {
  return cursor === undefined
    ? { limit: Math.max(SUPPORT_THREAD_PAGE_SIZE, SUPPORT_MESSAGE_PAGE_SIZE) }
    : {
        limit: Math.max(SUPPORT_THREAD_PAGE_SIZE, SUPPORT_MESSAGE_PAGE_SIZE),
        cursor,
      };
}

function toThreadView(thread: SupportThreadRecord): SupportThreadView {
  return {
    id: thread.id,
    subject: thread.subject,
    status: thread.status,
    createdAt: thread.createdAt.toISOString(),
    lastMessageAt: thread.lastMessageAt.toISOString(),
    closedAt: thread.closedAt === null ? null : thread.closedAt.toISOString(),
  };
}

function toStaffThreadView(
  thread: SupportThreadRecord,
  viewerId: string | null,
): SupportStaffThreadView {
  return {
    ...toThreadView(thread),
    claimed: thread.claimedByUserId !== null,
    claimedByMe: thread.claimedByUserId !== null && thread.claimedByUserId === viewerId,
    heldByOther: thread.claimedByUserId !== null && thread.claimedByUserId !== viewerId,
  };
}

function toMessageView(
  message: SupportMessageRecord,
  ownerUserId: string,
  attachments: readonly SupportAttachmentRecord[],
): SupportMessageView {
  return {
    id: message.id,
    author: message.authorUserId === ownerUserId ? 'caller' : 'staff',
    body: message.body,
    createdAt: message.createdAt.toISOString(),
    attachments: attachments.map((attachment) => ({
      id: attachment.id,
      contentType: attachment.contentType,
      sizeBytes: attachment.sizeBytes,
    })),
  };
}

function toThreadPage(rows: readonly SupportThreadRecord[]): SupportThreadPage {
  const shown = rows.slice(0, SUPPORT_THREAD_PAGE_SIZE);
  const last = shown[shown.length - 1];

  return {
    threads: shown.map(toThreadView),
    nextCursor: rows.length > shown.length && last !== undefined ? last.id : null,
  };
}
