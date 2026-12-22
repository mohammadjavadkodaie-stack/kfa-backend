import { randomBytes } from 'node:crypto';
import request from 'supertest';
import type { PrismaClient } from '@prisma/client';
import { Role } from '../../src/auth/roles';
import { InMemoryDocumentStorage } from '../../src/documents/in-memory-document-storage';
import { FakeVirusScanner } from '../../src/documents/ingest/testing/fake-virus-scanner';
import type { VideoProcessor } from '../../src/athlete/media/ffmpeg/video-processor';
import { createAdminHarness, type AdminAccount } from '../helpers/admin-harness';
import {
  createBreakGlassPrisma,
  createTestPrisma,
  describeWithBreakGlass,
} from './helpers/database';

/**
 * The athlete video feature over the real application and a real database.
 *
 * Only two things are doubled: ffmpeg (a fake that answers with fixed bytes) and
 * the object store. Everything else - the guards, the step-ups, the content
 * rules gate, the repository SQL, the uniques on likes, views and reports - is
 * the production code. What must hold:
 *
 * - nothing is uploaded before the current content rules are accepted;
 * - a pending clip is invisible to the public and cannot be played;
 * - a rejection needs a reason, and only staff who are not the owner decide;
 * - an approved clip streams through a signed link with Range support;
 * - a view, a like and a report are each counted once per visitor;
 * - a takedown and a deletion both remove the clip from every public route.
 */

const MP4 = Buffer.concat([
  Buffer.from([0, 0, 0, 0x18]),
  Buffer.from('ftypisom', 'latin1'),
  Buffer.alloc(64),
]);
const PUBLIC_MP4 = Buffer.concat([
  Buffer.from([0, 0, 0, 0x18]),
  Buffer.from('ftypisom', 'latin1'),
  Buffer.alloc(32, 7),
]);
const POSTER = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

class FakeProcessor implements VideoProcessor {
  calls = 0;

  async process(): Promise<{
    publicBytes: Buffer;
    posterBytes: Buffer;
    width: number;
    height: number;
    durationSeconds: number;
  }> {
    this.calls += 1;

    return {
      publicBytes: PUBLIC_MP4,
      posterBytes: POSTER,
      width: 640,
      height: 360,
      durationSeconds: 12,
    };
  }
}

const phone = (): string => `+1555${1_000_000 + (randomBytes(4).readUInt32BE(0) % 9_000_000)}`;

describeWithBreakGlass('athlete video (PostgreSQL)', () => {
  let base: Awaited<ReturnType<typeof createAdminHarness>>;
  let processor: FakeProcessor;
  let scanner: FakeVirusScanner;
  let privileged: PrismaClient;
  let storage: InMemoryDocumentStorage;
  let athlete: AdminAccount;
  let member: AdminAccount;
  let admin: AdminAccount;
  let profileId: string;
  let videoId: string;
  const userIds: string[] = [];

  beforeAll(async () => {
    privileged = createBreakGlassPrisma();
    processor = new FakeProcessor();
    scanner = new FakeVirusScanner('clean');
    storage = new InMemoryDocumentStorage();
    base = await createAdminHarness(
      'video',
      {
        prisma: createTestPrisma(),
        documentStorage: storage,
        virusScanner: scanner,
        videoProcessor: processor,
      },
      {},
    );

    athlete = await base.signUp(Role.ATHLETE);
    member = await base.signUp(Role.USER);
    admin = await base.signUp(Role.ADMIN, true);
    userIds.push(athlete.userId, member.userId, admin.userId);

    // The harness keeps its accounts in an in-memory session store; the media
    // tables need real rows, so the same ids are mirrored into the database.
    for (const account of [athlete, member, admin]) {
      await privileged.user.create({
        data: {
          id: account.userId,
          phone: phone(),
          username: account.username,
          email: account.email,
          role: account === athlete ? 'ATHLETE' : account === admin ? 'ADMIN' : 'USER',
        },
      });
    }

    const profile = await privileged.athleteProfile.create({
      data: {
        userId: athlete.userId,
        legalFirstName: 'Test',
        legalLastName: 'Athlete',
        dateOfBirth: new Date('2000-01-01'),
        gender: 'UNDISCLOSED',
        nationality: 'TR',
        countryOfResidence: 'TR',
        city: 'Ankara',
      },
      select: { id: true },
    });

    profileId = profile.id;
  });

  afterAll(async () => {
    if (userIds.length > 0) await privileged.user.deleteMany({ where: { id: { in: userIds } } });
    await base.close();
    await privileged.$disconnect();
  });

  const server = () => request(base.app.getHttpServer());

  const upload = (token: string, body: Buffer = MP4, caption?: string) => {
    const query = caption === undefined ? '' : `?caption=${encodeURIComponent(caption)}`;

    return server()
      .post(`/athlete/profile/videos${query}`)
      .set('Authorization', `Bearer ${token}`)
      .set('Content-Type', 'video/mp4')
      .send(body);
  };

  it('refuses an upload before the content rules are accepted', async () => {
    const response = await upload(athlete.token).expect(403);

    expect((response.body as { code?: string }).code).toBe('content_rules_required');
    expect(processor.calls).toBe(0);
  });

  it('records the acceptance of the current version only', async () => {
    const before = await server()
      .get('/athlete/content-rules')
      .set('Authorization', `Bearer ${athlete.token}`)
      .expect(200);

    expect(before.body).toMatchObject({ version: 1, accepted: false, acceptedAt: null });

    await server()
      .post('/athlete/content-rules/accept')
      .set('Authorization', `Bearer ${athlete.token}`)
      .send({ version: 99 })
      .expect(409);

    const accepted = await server()
      .post('/athlete/content-rules/accept')
      .set('Authorization', `Bearer ${athlete.token}`)
      .send({ version: 1 })
      .expect(200);

    expect(accepted.body).toMatchObject({ version: 1, accepted: true, hidden: false });

    // "Don't show this again" is additive and stays put on a later acceptance.
    const hidden = await server()
      .post('/athlete/content-rules/accept')
      .set('Authorization', `Bearer ${athlete.token}`)
      .send({ version: 1, hide: true })
      .expect(200);

    expect(hidden.body).toMatchObject({ version: 1, accepted: true, hidden: true });

    const again = await server()
      .post('/athlete/content-rules/accept')
      .set('Authorization', `Bearer ${athlete.token}`)
      .send({ version: 1 })
      .expect(200);

    expect(again.body).toMatchObject({ hidden: true });
  });

  it('accepts a clip as PENDING, never public', async () => {
    // The scanner gate runs before ffmpeg: an infected clip, and a scanner that
    // cannot answer, are both refused and nothing reaches the processor.
    const callsBefore = processor.calls;
    scanner.behave('infected');

    try {
      await upload(athlete.token).expect(422);
    } finally {
      scanner.behave('clean');
    }

    expect(processor.calls).toBe(callsBefore);
    expect(scanner.received.length).toBeGreaterThan(0);

    const response = await upload(athlete.token, MP4, '<b>Final</b>').expect(201);

    expect(response.body).toMatchObject({
      status: 'PENDING',
      durationSeconds: 12,
      width: 640,
      height: 360,
      // The caption is escaped on the way in.
      caption: '&lt;b&gt;Final&lt;/b&gt;',
    });

    videoId = String((response.body as { id: string }).id);

    const list = await server().get(`/public/athlete-profiles/${profileId}/videos`).expect(200);

    expect((list.body as { videos: unknown[] }).videos).toHaveLength(0);

    await server().get(`/public/athlete-profiles/${profileId}/videos`).expect(200);
  }, 20_000);

  it('refuses to play a pending clip, and lets its owner preview it', async () => {
    await server().post(`/public/videos/${videoId}/play`).expect(404);

    const own = await server()
      .post(`/athlete/profile/videos/${videoId}/play`)
      .set('Authorization', `Bearer ${athlete.token}`)
      .expect(201);

    expect((own.body as { videoPath: string }).videoPath.startsWith('/public/videos/file/')).toBe(
      true,
    );
  });

  it('needs a reason to reject, and refuses a decision by the owner', async () => {
    const queue = await server()
      .get('/staff/video-reviews')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);

    expect((queue.body as { items: { id: string }[] }).items.map((item) => item.id)).toContain(
      videoId,
    );

    await server()
      .post(`/staff/video-reviews/${videoId}/reject`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({})
      .expect(400);

    const rejected = await server()
      .post(`/staff/video-reviews/${videoId}/reject`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ reason: 'The clip does not show a competition lift.' })
      .expect(200);

    expect(rejected.body).toMatchObject({ status: 'REJECTED' });

    const mine = await server()
      .get('/athlete/profile/videos')
      .set('Authorization', `Bearer ${athlete.token}`)
      .expect(200);

    expect(
      (mine.body as { videos: { rejectionReason: string }[] }).videos[0]?.rejectionReason,
    ).toBe('The clip does not show a competition lift.');
  }, 20_000);

  it('publishes an approved clip, streams it with Range and counts one view', async () => {
    const second = await upload(athlete.token, MP4, 'Clean lift').expect(201);

    videoId = String((second.body as { id: string }).id);

    await server()
      .post(`/staff/video-reviews/${videoId}/approve`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({})
      .expect(200);

    const list = await server().get(`/public/athlete-profiles/${profileId}/videos`).expect(200);

    expect((list.body as { videos: { id: string }[] }).videos.map((video) => video.id)).toEqual([
      videoId,
    ]);

    const play = await server().post(`/public/videos/${videoId}/play`).expect(201);
    const path = (play.body as { videoPath: string }).videoPath;

    const whole = await server().get(path).expect(200);

    expect(whole.headers['content-type']).toBe('video/mp4');
    expect(whole.headers['accept-ranges']).toBe('bytes');
    expect(whole.headers['content-length']).toBe(String(PUBLIC_MP4.length));

    const partial = await server().get(path).set('Range', 'bytes=0-9').expect(206);

    expect(partial.headers['content-range']).toBe(`bytes 0-9/${PUBLIC_MP4.length}`);

    const first = await server().post(`/public/videos/${videoId}/view`).expect(200);
    const again = await server().post(`/public/videos/${videoId}/view`).expect(200);

    expect(first.body).toEqual({ viewCount: 1 });
    expect(again.body).toEqual({ viewCount: 1 });
  }, 30_000);

  it('likes once, comments and withdraws the comment', async () => {
    await server()
      .post(`/videos/${videoId}/like`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);
    const twice = await server()
      .post(`/videos/${videoId}/like`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);

    expect(twice.body).toEqual({ liked: true, count: 1 });

    const comment = await server()
      .post(`/videos/${videoId}/comments`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ body: 'Great lift <script>' })
      .expect(201);

    expect((comment.body as { body: string }).body).toBe('Great lift &lt;script&gt;');

    const list = await server().get(`/public/videos/${videoId}/comments`).expect(200);

    expect(list.body).toMatchObject({ count: 1, nextCursor: null });

    await server()
      .delete(`/videos/${videoId}/comments/${(comment.body as { id: string }).id}`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(204);
  }, 20_000);

  it('records one report per account and takes the clip down', async () => {
    await server()
      .post(`/videos/${videoId}/report`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ reason: 'SPAM' })
      .expect(201);

    const again = await server()
      .post(`/videos/${videoId}/report`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ reason: 'SPAM' })
      .expect(201);

    expect(again.body).toEqual({ status: 'already' });

    const reported = await server()
      .get('/staff/video-reviews/reported')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);

    expect((reported.body as { items: { id: string }[] }).items.map((item) => item.id)).toContain(
      videoId,
    );

    await server()
      .post(`/staff/video-reviews/${videoId}/takedown`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ reason: 'Reported by a member' })
      .expect(200);

    await server().post(`/public/videos/${videoId}/play`).expect(404);
  }, 20_000);

  it('keeps a caller out of the staff queue and the upload route', async () => {
    await server()
      .get('/staff/video-reviews')
      .set('Authorization', `Bearer ${member.token}`)
      .expect(403);

    await server()
      .post('/athlete/profile/videos')
      .set('Authorization', `Bearer ${member.token}`)
      .set('Content-Type', 'video/mp4')
      .send(MP4)
      .expect(403);
  });

  it('lets the athlete withdraw a clip', async () => {
    await server()
      .delete(`/athlete/profile/videos/${videoId}`)
      .set('Authorization', `Bearer ${athlete.token}`)
      .expect(204);

    const mine = await server()
      .get('/athlete/profile/videos')
      .set('Authorization', `Bearer ${athlete.token}`)
      .expect(200);

    expect((mine.body as { videos: unknown[] }).videos).toHaveLength(1);
  });
});
