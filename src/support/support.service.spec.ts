import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { PinoLogger } from 'nestjs-pino';
import { AuditService } from '../audit/audit.service';
import type { PolicySubject } from '../auth/policy/access-policy';
import { Role } from '../auth/roles';
import type { SupportNotices } from './support-notices';
import { InMemorySupportRepository } from './testing/in-memory-support';
import { SUPPORT_MESSAGE_PAGE_SIZE, SupportService } from './support.service';

const CALLER: PolicySubject = { id: '11111111-1111-4111-8111-111111111111', role: Role.USER };
const OTHER_CALLER: PolicySubject = {
  id: '22222222-2222-4222-8222-222222222222',
  role: Role.ATHLETE,
};
const ADMIN: PolicySubject = { id: '33333333-3333-4333-8333-333333333333', role: Role.ADMIN };
const OTHER_ADMIN: PolicySubject = { id: '44444444-4444-4444-8444-444444444444', role: Role.ADMIN };
const OWNER: PolicySubject = { id: '55555555-5555-4555-8555-555555555555', role: Role.OWNER };
const REQUEST_ID = 'req-1';

describe('SupportService', () => {
  let repository: InMemorySupportRepository;
  let notices: { threadOpened: jest.Mock; repliedToCaller: jest.Mock };
  let audit: { record: jest.Mock };
  let service: SupportService;

  beforeEach(() => {
    repository = new InMemorySupportRepository();
    notices = {
      threadOpened: jest.fn(async () => undefined),
      repliedToCaller: jest.fn(async () => undefined),
    };
    audit = { record: jest.fn(async () => ({})) };
    service = new SupportService(
      repository,
      notices as unknown as SupportNotices,
      audit as unknown as AuditService,
      { warn: jest.fn() } as unknown as PinoLogger,
    );
  });

  it('opens a thread with its first message and tells every staff account', async () => {
    const opened = await service.open(
      CALLER,
      { subject: 'Entry payment', body: 'I paid but my entry is not confirmed.' },
      REQUEST_ID,
    );

    expect(opened.thread.subject).toBe('Entry payment');
    expect(opened.thread.status).toBe('OPEN');
    expect(repository.messages).toHaveLength(1);
    expect(repository.messages[0]?.id).toBe(opened.messageId);
    expect(repository.messages[0]?.authorRole).toBe('USER');
    expect(notices.threadOpened).toHaveBeenCalledWith(CALLER.id, REQUEST_ID);
  });

  it('lists only the caller own threads, newest activity first', async () => {
    const first = repository.seedThread({ ownerUserId: CALLER.id, lastMessageAt: new Date(1) });
    const second = repository.seedThread({ ownerUserId: CALLER.id, lastMessageAt: new Date(2) });

    repository.seedThread({ ownerUserId: OTHER_CALLER.id, lastMessageAt: new Date(3) });

    const page = await service.listMine(CALLER);

    expect(page.threads.map((thread) => thread.id)).toEqual([second.thread.id, first.thread.id]);
    expect(page.nextCursor).toBeNull();
  });

  it('answers a foreign thread exactly like a missing one', async () => {
    const { thread } = repository.seedThread({ ownerUserId: OTHER_CALLER.id });

    await expect(service.conversation(CALLER, thread.id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.conversation(CALLER, 'missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('walks a long conversation one page at a time', async () => {
    const { thread } = repository.seedThread({
      ownerUserId: CALLER.id,
      lastMessageAt: new Date(0),
    });

    for (let index = 0; index < SUPPORT_MESSAGE_PAGE_SIZE + 2; index += 1) {
      await repository.appendMessage({
        threadId: thread.id,
        authorUserId: CALLER.id,
        authorRole: 'USER',
        body: `message ${index}`,
        now: new Date(index + 10),
      });
    }

    const first = await service.conversation(CALLER, thread.id);

    expect(first.messages).toHaveLength(SUPPORT_MESSAGE_PAGE_SIZE);
    expect(first.nextCursor).not.toBeNull();
    expect(first.messages[first.messages.length - 1]?.body).toBe(
      `message ${SUPPORT_MESSAGE_PAGE_SIZE + 1}`,
    );

    const older = await service.conversation(CALLER, thread.id, first.nextCursor ?? undefined);

    expect(older.messages).toHaveLength(3);
    expect(older.messages[0]?.body).toBe('First message');
    expect(older.nextCursor).toBeNull();
  });

  it('refuses a reply in a closed thread', async () => {
    const { thread } = repository.seedThread({ ownerUserId: CALLER.id, status: 'CLOSED' });

    await expect(service.reply(CALLER, thread.id, 'Hello')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('claims an unclaimed thread for the first admin who opens it', async () => {
    const { thread } = repository.seedThread({ ownerUserId: CALLER.id });

    const first = await service.staffConversation(ADMIN, thread.id, REQUEST_ID);

    expect(first.thread.claimedByMe).toBe(true);
    expect(first.thread.heldByOther).toBe(false);
    expect(repository.threads[0]?.claimedByUserId).toBe(ADMIN.id);

    const second = await service.staffConversation(OTHER_ADMIN, thread.id, REQUEST_ID);

    expect(second.thread.claimedByMe).toBe(false);
    expect(second.thread.heldByOther).toBe(true);
    expect(second.messages).toHaveLength(1);
    // The first claim is the only claim, and it is in the trail once.
    expect(
      audit.record.mock.calls.filter((call) => call[0].action === 'support.thread_claimed'),
    ).toHaveLength(1);
  });

  it('never claims a closed thread', async () => {
    const { thread } = repository.seedThread({ ownerUserId: CALLER.id, status: 'CLOSED' });

    const seen = await service.staffConversation(ADMIN, thread.id, REQUEST_ID);

    expect(seen.thread.claimed).toBe(false);
    expect(repository.threads[0]?.claimedByUserId).toBeNull();
  });

  it('writes an owner supervision read to the trail before serving it', async () => {
    const { thread } = repository.seedThread({ ownerUserId: CALLER.id });

    await service.staffConversation(OWNER, thread.id, REQUEST_ID);

    const actions = audit.record.mock.calls.map((call) => call[0].action);

    expect(actions).toContain('support.owner_viewed');
    expect(audit.record.mock.calls[0]?.[0]).toMatchObject({
      action: 'support.thread_claimed',
      actorId: OWNER.id,
      targetId: thread.id,
      targetType: 'support_thread',
    });
  });

  it('refuses an owner read the chain cannot record', async () => {
    const { thread } = repository.seedThread({ ownerUserId: CALLER.id });

    audit.record.mockImplementation(async (input: { action: string }) => {
      if (input.action === 'support.owner_viewed') throw new Error('chain unavailable');

      return {};
    });

    await expect(service.staffConversation(OWNER, thread.id, REQUEST_ID)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('lets the claimant answer and tells the caller, and refuses another admin', async () => {
    const { thread } = repository.seedThread({
      ownerUserId: CALLER.id,
      claimedByUserId: ADMIN.id,
    });

    await expect(
      service.staffReply(OTHER_ADMIN, thread.id, 'Not mine to answer', REQUEST_ID),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const answer = await service.staffReply(ADMIN, thread.id, 'We are on it', REQUEST_ID);

    expect(answer.author).toBe('staff');
    expect(answer.body).toBe('We are on it');
    expect(notices.repliedToCaller).toHaveBeenCalledWith(CALLER.id, REQUEST_ID);
  });

  it('lets an owner answer a thread a colleague holds', async () => {
    const { thread } = repository.seedThread({
      ownerUserId: CALLER.id,
      claimedByUserId: ADMIN.id,
    });

    await expect(
      service.staffReply(OWNER, thread.id, 'Owner here', REQUEST_ID),
    ).resolves.toMatchObject({ author: 'staff' });
  });

  it('closes once, for the claimant, and refuses a second close', async () => {
    const { thread } = repository.seedThread({
      ownerUserId: CALLER.id,
      claimedByUserId: ADMIN.id,
    });

    const closed = await service.staffClose(ADMIN, thread.id, REQUEST_ID);

    expect(closed.status).toBe('CLOSED');
    expect(closed.closedAt).not.toBeNull();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'support.thread_closed', targetId: thread.id }),
    );

    await expect(service.staffClose(ADMIN, thread.id, REQUEST_ID)).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(service.reply(CALLER, thread.id, 'One more thing')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('refuses a close by another admin', async () => {
    const { thread } = repository.seedThread({
      ownerUserId: CALLER.id,
      claimedByUserId: ADMIN.id,
    });

    await expect(service.staffClose(OTHER_ADMIN, thread.id, REQUEST_ID)).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    expect(repository.threads[0]?.status).toBe('OPEN');
  });
});
