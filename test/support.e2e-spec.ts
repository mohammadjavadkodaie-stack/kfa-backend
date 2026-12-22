import request from 'supertest';
import { Role } from '../src/auth/roles';
import { buildJpeg } from '../src/documents/ingest/testing/image-fixtures';
import { MAX_UPLOAD_BYTES } from '../src/documents/ingest/ingest.constants';
import type { SupportConversation, SupportStaffConversation } from '../src/support/support.service';
import { createSupportHarness, type SupportHarness } from './helpers/support-harness';
import type { AdminAccount } from './helpers/admin-harness';

/**
 * Stage 16: the support chat routes over the real application.
 *
 * The guards, the pipe, the claim, the ingest pipeline, the envelopes and the
 * limits are the real ones; only the tables, the inbox, the bucket and the
 * scanner are in memory. What must hold:
 *
 * - a conversation belongs to the caller who opened it and answers 404 for
 *   everybody else, exactly like a missing thread;
 * - the first staff member who opens an unclaimed thread claims it, and another
 *   admin can read it but not answer it;
 * - an owner reads everything and every such read is written to the trail;
 * - a closed thread is final: no reply, no attachment, no reopen;
 * - an attachment is a sanitized image behind a short-lived link, served as a
 *   download, and everything else is refused.
 */

const JPEG = buildJpeg();
const HTML = Buffer.from(`<html><body>${'x'.repeat(64)}</body></html>`, 'latin1');

describe('Support chat routes (e2e)', () => {
  let base: SupportHarness;
  let caller: AdminAccount;
  let otherCaller: AdminAccount;
  let admin: AdminAccount;
  let otherAdmin: AdminAccount;
  let owner: AdminAccount;
  let gatedAdmin: AdminAccount;
  let threadId: string;
  let firstMessageId: string;
  let attachmentId: string;
  let downloadPath: string;

  beforeAll(async () => {
    base = await createSupportHarness('support');
    caller = await base.signUp(Role.USER);
    otherCaller = await base.signUp(Role.ATHLETE);
    admin = await base.signUp(Role.ADMIN, true);
    otherAdmin = await base.signUp(Role.ADMIN, true);
    owner = await base.signUp(Role.OWNER, true);
    // A staff session that never proved its second factor.
    gatedAdmin = await base.signUp(Role.ADMIN, false);
  });

  afterAll(async () => {
    await base.close();
  });

  const server = () => request(base.app.getHttpServer());
  const get = (path: string, token?: string) => {
    const call = server().get(path);

    return token === undefined ? call : call.set('Authorization', `Bearer ${token}`);
  };
  const post = (path: string, token: string, body?: object) => {
    const call = server().post(path).set('Authorization', `Bearer ${token}`);

    return body === undefined ? call : call.send(body);
  };

  it('refuses every route to an anonymous caller', async () => {
    await server().post('/support/threads').send({ subject: 'Hello', body: 'Hi' }).expect(401);
    await server().get('/support/threads').expect(401);
    await server().get('/admin/support/threads').expect(401);
    await server()
      .post('/support/attachments?message=11111111-1111-4111-8111-111111111111')
      .expect(401);
    await server().get('/support/files/not-a-token').expect(404);
  });

  it('opens a thread with its first message', async () => {
    const response = await post('/support/threads', caller.token, {
      subject: 'Entry payment not confirmed',
      body: 'I paid for the Ankara cup but the entry still shows unpaid.',
    }).expect(201);
    const body = response.body as { thread: Record<string, unknown>; messageId: string };

    expect(Object.keys(body).sort()).toEqual(['messageId', 'thread']);
    expect(body.thread).toMatchObject({
      subject: 'Entry payment not confirmed',
      status: 'OPEN',
      closedAt: null,
    });
    expect(Object.keys(body.thread).sort()).toEqual([
      'closedAt',
      'createdAt',
      'id',
      'lastMessageAt',
      'status',
      'subject',
    ]);

    threadId = String(body.thread.id);
    firstMessageId = body.messageId;
  });

  it('tells every staff account about a new thread, and nobody else', async () => {
    const notices = base.notifications.rows.filter((row) => row.kind === 'support_thread_opened');
    const recipients = notices.map((row) => row.userId);

    expect(recipients).toContain(admin.userId);
    expect(recipients).toContain(owner.userId);
    expect(recipients).not.toContain(caller.userId);
    expect(recipients).not.toContain(otherCaller.userId);
  });

  it('refuses a malformed thread', async () => {
    for (const body of [
      { subject: 'Hi', body: 'Hello' },
      { subject: 'A real subject', body: '' },
      { subject: 'A real subject', body: 'Hello', status: 'CLOSED' },
      { subject: 'A real subject' },
    ]) {
      await post('/support/threads', caller.token, body).expect(400);
    }
  });

  it('shows the thread only to the caller who opened it', async () => {
    const mine = await get('/support/threads', caller.token).expect(200);

    expect((mine.body as { threads: unknown[] }).threads).toHaveLength(1);

    const others = await get('/support/threads', otherCaller.token).expect(200);

    expect((others.body as { threads: unknown[] }).threads).toHaveLength(0);
    await get(`/support/threads/${threadId}`, otherCaller.token).expect(404);
    await post(`/support/threads/${threadId}/messages`, otherCaller.token, { body: 'Hi' }).expect(
      404,
    );
  });

  it('keeps a staff session without a second factor out of the panel', async () => {
    const refused = await get('/admin/support/threads', gatedAdmin.token).expect(403);

    expect((refused.body as { code?: string }).code).toBe('second_factor_required');
  });

  it('lists subjects for staff without returning a message', async () => {
    const response = await get('/admin/support/threads', admin.token).expect(200);
    const body = response.body as {
      threads: Record<string, unknown>[];
      nextCursor: string | null;
    };

    expect(body.threads).toHaveLength(1);
    expect(body.threads[0]).toMatchObject({
      id: threadId,
      subject: 'Entry payment not confirmed',
      claimed: false,
      claimedByMe: false,
    });
    expect(JSON.stringify(body)).not.toContain('Ankara cup');
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('claims the thread for the first admin who opens it', async () => {
    const first = await get(`/admin/support/threads/${threadId}`, admin.token).expect(200);
    const conversation = first.body as SupportStaffConversation;

    expect(conversation.thread.claimedByMe).toBe(true);
    expect(conversation.thread.heldByOther).toBe(false);
    expect(conversation.messages[0]).toMatchObject({
      author: 'caller',
      body: 'I paid for the Ankara cup but the entry still shows unpaid.',
    });

    const second = await get(`/admin/support/threads/${threadId}`, otherAdmin.token).expect(200);
    const seen = second.body as SupportStaffConversation;

    expect(seen.thread.claimedByMe).toBe(false);
    expect(seen.thread.heldByOther).toBe(true);
  });

  it('records the claim in the audit chain', () => {
    const rows = base.rows('support.thread_claimed', threadId);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.actorId).toBe(admin.userId);
  });

  it('lets the claimant answer and tells the caller, and refuses another admin', async () => {
    await post(`/admin/support/threads/${threadId}/messages`, otherAdmin.token, {
      body: 'Not mine to answer',
    }).expect(403);

    const response = await post(`/admin/support/threads/${threadId}/messages`, admin.token, {
      body: 'We are checking the payment with our provider.',
    }).expect(201);

    expect(response.body).toMatchObject({
      author: 'staff',
      body: 'We are checking the payment with our provider.',
    });

    const notices = base.notifications.rows.filter(
      (row) => row.kind === 'support_reply' && row.userId === caller.userId,
    );

    expect(notices.length).toBeGreaterThan(0);
  });

  it('lets the caller answer in their own thread and refuses an empty one', async () => {
    const response = await post(`/support/threads/${threadId}/messages`, caller.token, {
      body: 'Thank you, here is the receipt number.',
    }).expect(201);

    expect(response.body).toMatchObject({ author: 'caller' });
    await post(`/support/threads/${threadId}/messages`, caller.token, { body: '   ' }).expect(400);
  });

  it('attaches a screenshot to a message the caller wrote', async () => {
    const conversation = await get(`/support/threads/${threadId}`, caller.token).expect(200);
    const first = (conversation.body as SupportConversation).messages[0];

    expect(first?.author).toBe('caller');
    firstMessageId = first?.id ?? firstMessageId;

    const response = await base
      .upload({
        token: caller.token,
        query: `message=${firstMessageId}`,
        body: JPEG,
        contentType: 'image/jpeg',
      })
      .expect(201);
    const body = response.body as { id: string; contentType: string; sizeBytes: number };

    expect(Object.keys(body).sort()).toEqual(['contentType', 'id', 'sizeBytes']);
    expect(body.contentType).toBe('image/jpeg');
    expect(body.sizeBytes).toBeGreaterThan(0);
    attachmentId = body.id;
  });

  it('refuses an attachment with no message, a foreign message or a bad type', async () => {
    const foreign = base.support.seedThread({ ownerUserId: otherCaller.userId });

    await base
      .upload({
        token: caller.token,
        query: `message=${foreign.message.id}`,
        body: JPEG,
        contentType: 'image/jpeg',
      })
      .expect(404);

    await base
      .upload({
        token: caller.token,
        query: 'message=not-a-uuid',
        body: JPEG,
        contentType: 'image/jpeg',
      })
      .expect(400);

    // An HTML page, a script or an SVG never becomes an image, whatever it claims.
    await base
      .upload({
        token: caller.token,
        query: `message=${firstMessageId}`,
        body: HTML,
        contentType: 'image/png',
      })
      .expect(422);

    // Video is not in the closed set of accepted types either.
    await base
      .upload({
        token: caller.token,
        query: `message=${firstMessageId}`,
        body: Buffer.concat([Buffer.from('ftypmp42', 'latin1'), Buffer.alloc(64)]),
        contentType: 'image/jpeg',
      })
      .expect(422);

    // A declared type outside the two is refused before the body is parsed.
    await base
      .upload({
        token: caller.token,
        query: `message=${firstMessageId}`,
        body: JPEG,
        contentType: 'text/html',
      })
      .expect(415);
  });

  it('refuses a file larger than the 10 MiB cap at the parser', async () => {
    await base
      .upload({
        token: caller.token,
        query: `message=${firstMessageId}`,
        body: Buffer.alloc(MAX_UPLOAD_BYTES + 1, 1),
        contentType: 'image/jpeg',
      })
      .expect(413);
  });

  it('mints a short-lived link and serves the file as a download', async () => {
    const link = await post(`/support/attachments/${attachmentId}/link`, caller.token).expect(201);
    const body = link.body as { path: string; expiresInSeconds: number };

    expect(body.path.startsWith('/support/files/')).toBe(true);
    expect(body.expiresInSeconds).toBeLessThanOrEqual(300);
    downloadPath = body.path;

    const file = await server()
      .get(downloadPath)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];

        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);

    expect(file.headers['content-type']).toBe('image/jpeg');
    // The stored row keeps no file name: the download is named after its type.
    expect(file.headers['content-disposition']).toBe('attachment; filename="attachment.jpg"');
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(file.headers['cache-control']).toBe('no-store');
    expect((file.body as Buffer).length).toBeGreaterThan(0);
  });

  it('answers a tampered or foreign link like a missing file', async () => {
    await server().get(`${downloadPath}x`).expect(404);
    await post(`/support/attachments/${attachmentId}/link`, otherCaller.token).expect(404);
  });

  it('audits an owner read of somebody else thread', async () => {
    await get(`/admin/support/threads/${threadId}`, owner.token).expect(200);

    const rows = base.rows('support.owner_viewed', threadId);

    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]?.actorId).toBe(owner.userId);
  });

  it('closes the thread for good', async () => {
    await post(`/admin/support/threads/${threadId}/close`, otherAdmin.token).expect(403);

    const closed = await post(`/admin/support/threads/${threadId}/close`, admin.token).expect(200);

    expect(closed.body).toMatchObject({ status: 'CLOSED' });
    expect(base.rows('support.thread_closed', threadId)).toHaveLength(1);

    await post(`/admin/support/threads/${threadId}/close`, admin.token).expect(409);
    await post(`/support/threads/${threadId}/messages`, caller.token, { body: 'One more' }).expect(
      409,
    );
    await base
      .upload({
        token: caller.token,
        query: `message=${firstMessageId}`,
        body: JPEG,
        contentType: 'image/jpeg',
      })
      .expect(409);
  });

  it('still shows a closed thread to staff, and an owner sees it with status ALL', async () => {
    const open = await get('/admin/support/threads', owner.token).expect(200);
    const openThreads = (open.body as { threads: { id: string; status: string }[] }).threads;

    // The default list is the open queue: a closed thread has left it.
    expect(openThreads.map((thread) => thread.id)).not.toContain(threadId);
    expect(openThreads.every((thread) => thread.status === 'OPEN')).toBe(true);

    const all = await get('/admin/support/threads?status=ALL', owner.token).expect(200);
    const threads = (all.body as { threads: { id: string; status: string }[] }).threads;

    expect(threads.map((thread) => thread.id)).toContain(threadId);
    expect(threads.find((thread) => thread.id === threadId)?.status).toBe('CLOSED');

    const seen = await get(`/admin/support/threads/${threadId}`, admin.token).expect(200);

    expect((seen.body as SupportStaffConversation).thread.status).toBe('CLOSED');
  });

  it('keeps a caller out of the staff panel', async () => {
    await get('/admin/support/threads', caller.token).expect(403);
    await get(`/admin/support/threads/${threadId}`, caller.token).expect(403);
  });
});
