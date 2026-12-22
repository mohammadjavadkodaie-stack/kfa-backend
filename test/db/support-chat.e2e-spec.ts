import { randomBytes, randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import {
  createBreakGlassPrisma,
  createTestPrisma,
  describeWithBreakGlass,
} from './helpers/database';

/**
 * Support chat at the database (stage 16).
 *
 * The API refuses a hand-off, a reopen and an edit long before a statement is
 * built, and the runtime role is not allowed to try. This suite proves the four
 * guarantees that live in the schema:
 *
 * 1. a claim is atomic - two conditional UPDATEs racing leave exactly one winner;
 * 2. a claim cannot move or be released, and a closed thread cannot reopen;
 * 3. the runtime role can only read and append a message, and only move the
 *    claim/activity/close columns of a thread;
 * 4. the CHECKs refuse an inconsistent row before it can exist.
 */

const phone = (): string => `+1555${1_000_000 + (randomBytes(4).readUInt32BE(0) % 9_000_000)}`;
const username = (prefix: string): string => `${prefix}_${randomBytes(6).toString('hex')}`;

describeWithBreakGlass('support chat (PostgreSQL)', () => {
  let app: PrismaClient;
  let privileged: PrismaClient;
  const userIds: string[] = [];
  const threadIds: string[] = [];

  beforeAll(() => {
    app = createTestPrisma();
    privileged = createBreakGlassPrisma();
  });

  afterAll(async () => {
    if (threadIds.length > 0) {
      await privileged.supportAttachment.deleteMany({ where: { threadId: { in: threadIds } } });
      await privileged.supportMessage.deleteMany({ where: { threadId: { in: threadIds } } });
      await privileged.supportThread.deleteMany({ where: { id: { in: threadIds } } });
    }

    if (userIds.length > 0) {
      await privileged.user.deleteMany({ where: { id: { in: userIds } } });
    }

    await app.$disconnect();
    await privileged.$disconnect();
  });

  async function user(prefix: string): Promise<string> {
    const row = await app.user.create({
      data: { phone: phone(), username: username(prefix) },
      select: { id: true },
    });

    userIds.push(row.id);

    return row.id;
  }

  async function openThread(ownerUserId: string): Promise<string> {
    const thread = await app.supportThread.create({
      data: { ownerUserId, subject: 'A database question', lastMessageAt: new Date() },
      select: { id: true },
    });

    threadIds.push(thread.id);

    return thread.id;
  }

  it('lets exactly one of two racing claims win', async () => {
    const owner = await user('sc_owner');
    const staffA = await user('sc_a');
    const staffB = await user('sc_b');
    const threadId = await openThread(owner);
    const now = new Date();

    // The statement the repository issues, run twice at once: the predicate is
    // the claim, so PostgreSQL can only let one of them change the row.
    const results = await Promise.all([
      app.supportThread.updateMany({
        where: { id: threadId, status: 'OPEN', claimedByUserId: null },
        data: { claimedByUserId: staffA, claimedAt: now },
      }),
      app.supportThread.updateMany({
        where: { id: threadId, status: 'OPEN', claimedByUserId: null },
        data: { claimedByUserId: staffB, claimedAt: now },
      }),
    ]);

    expect(results.map((result) => result.count).sort()).toEqual([0, 1]);

    const stored = await app.supportThread.findUniqueOrThrow({
      where: { id: threadId },
      select: { claimedByUserId: true },
    });

    expect([staffA, staffB]).toContain(stored.claimedByUserId);
  });

  it('refuses a released, moved or reopened claim, for every role', async () => {
    const owner = await user('sc_owner');
    const staff = await user('sc_staff');
    const otherStaff = await user('sc_other');
    const threadId = await openThread(owner);

    await app.supportThread.update({
      where: { id: threadId },
      data: { claimedByUserId: staff, claimedAt: new Date() },
    });

    await expect(
      app.supportThread.update({
        where: { id: threadId },
        data: { claimedByUserId: null, claimedAt: null },
      }),
    ).rejects.toThrow(/support claim cannot move or be released/u);

    await expect(
      app.supportThread.update({
        where: { id: threadId },
        data: { claimedByUserId: otherStaff, claimedAt: new Date() },
      }),
    ).rejects.toThrow(/support claim cannot move or be released/u);

    await app.supportThread.update({
      where: { id: threadId },
      data: { status: 'CLOSED', closedAt: new Date(), closedByUserId: staff },
    });

    await expect(
      app.supportThread.update({ where: { id: threadId }, data: { status: 'OPEN' } }),
    ).rejects.toThrow(/closed support thread cannot be reopened/u);
  });

  it('refuses to move a thread to another owner', async () => {
    const owner = await user('sc_owner');
    const stranger = await user('sc_stranger');
    const threadId = await openThread(owner);

    // The runtime role may not even name the column.
    await expect(
      app.supportThread.update({ where: { id: threadId }, data: { ownerUserId: stranger } }),
    ).rejects.toThrow(/permission denied/u);

    // The break-glass role may: the trigger is the second line of defence.
    await expect(
      privileged.supportThread.update({
        where: { id: threadId },
        data: { ownerUserId: stranger },
      }),
    ).rejects.toThrow(/support thread owner cannot change/u);
  });

  it('gives the runtime role no delete and no way to rewrite a message', async () => {
    const owner = await user('sc_owner');
    const threadId = await openThread(owner);
    const message = await app.supportMessage.create({
      data: { threadId, authorUserId: owner, authorRole: 'USER', body: 'Please help' },
      select: { id: true },
    });

    await expect(
      app.supportMessage.update({ where: { id: message.id }, data: { body: 'Rewritten' } }),
    ).rejects.toThrow(/permission denied/u);

    await expect(app.supportMessage.deleteMany({ where: { threadId } })).rejects.toThrow(
      /permission denied/u,
    );

    await expect(app.supportThread.deleteMany({ where: { id: threadId } })).rejects.toThrow(
      /permission denied/u,
    );

    await expect(
      app.supportThread.update({ where: { id: threadId }, data: { subject: 'Changed' } }),
    ).rejects.toThrow(/permission denied/u);
  });

  it('refuses an attachment type, a size or a digest outside the contract', async () => {
    const owner = await user('sc_owner');
    const threadId = await openThread(owner);
    const message = await app.supportMessage.create({
      data: { threadId, authorUserId: owner, authorRole: 'USER', body: 'Screenshot attached' },
      select: { id: true },
    });
    const base = {
      threadId,
      messageId: message.id,
      uploadedByUserId: owner,
      objectKey: randomUUID(),
      sizeBytes: 128,
      sha256: 'a'.repeat(64),
      keyId: 'v1',
      wrappedDek: new Uint8Array(61),
      iv: new Uint8Array(12),
      authTag: new Uint8Array(16),
    };

    await expect(
      app.supportAttachment.create({ data: { ...base, contentType: 'text/html' } }),
    ).rejects.toThrow(/content_type_known_check/u);

    await expect(
      app.supportAttachment.create({
        data: { ...base, objectKey: randomUUID(), contentType: 'image/png', sha256: 'short' },
      }),
    ).rejects.toThrow(/sha256_format_check/u);

    await expect(
      app.supportAttachment.create({
        data: { ...base, objectKey: randomUUID(), contentType: 'image/png', sizeBytes: 0 },
      }),
    ).rejects.toThrow(/size_bytes_positive_check/u);

    // The one row that does fit the contract is stored.
    const stored = await app.supportAttachment.create({
      data: { ...base, objectKey: randomUUID(), contentType: 'image/png' },
      select: { id: true, status: true },
    });

    expect(stored.status).toBe('ACTIVE');
  });

  it('refuses a half-written claim and a closed thread without its stamp', async () => {
    const owner = await user('sc_owner');

    await expect(
      app.supportThread.create({
        data: {
          ownerUserId: owner,
          subject: 'Half a claim',
          lastMessageAt: new Date(),
          claimedByUserId: owner,
        },
      }),
    ).rejects.toThrow(/claim_pair_check/u);

    await expect(
      app.supportThread.create({
        data: {
          ownerUserId: owner,
          subject: 'Closed without a stamp',
          lastMessageAt: new Date(),
          status: 'CLOSED',
        },
      }),
    ).rejects.toThrow(/closed_pair_check/u);

    await expect(
      app.supportThread.create({
        data: { ownerUserId: owner, subject: 'ab', lastMessageAt: new Date() },
      }),
    ).rejects.toThrow(/subject_length_check/u);

    await expect(
      app.supportThread.create({
        data: {
          ownerUserId: owner,
          subject: 'Two\nlines',
          lastMessageAt: new Date(),
        },
      }),
    ).rejects.toThrow(/subject_plain_check/u);
  });

  it('refuses an empty message body', async () => {
    const owner = await user('sc_owner');
    const threadId = await openThread(owner);

    await expect(
      app.supportMessage.create({
        data: { threadId, authorUserId: owner, authorRole: 'USER', body: '' },
      }),
    ).rejects.toThrow(/body_length_check/u);
  });
});
