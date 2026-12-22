import request from 'supertest';
import { Role } from '../src/auth/roles';
import { InMemoryNotificationRepository } from './helpers/in-memory-notifications';
import { createAdminHarness, type AdminHarness } from './helpers/admin-harness';

/**
 * Stage 14: the two-person approval queue is gone.
 *
 * What must hold over HTTP:
 *
 * - the queue routes answer 404, so nothing can be queued or approved;
 * - a privileged change runs directly for the caller who proved a fresh second
 *   factor, is written to the audit chain, and notifies the *other* owner;
 * - the audit trail is readable by an owner and by nobody else.
 */

describe('two-person approval removed (e2e)', () => {
  let harness: AdminHarness;
  let notifications: InMemoryNotificationRepository;

  beforeAll(async () => {
    notifications = new InMemoryNotificationRepository();
    harness = await createAdminHarness('approval', { notificationRepository: notifications });
  });

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(() => {
    notifications.rows.length = 0;
  });

  const server = () => request(harness.app.getHttpServer());
  const uuid = () => '11111111-1111-4111-8111-111111111111';

  it('no longer exposes the approval queue', async () => {
    const owner = await harness.signUp(Role.OWNER, true);

    const list = await harness.post('/admin/pending-approvals', owner.token, {}).expect(404);

    // The refusal keeps the app's generic envelope, with no hint of the old queue.
    expect(list.body).toMatchObject({ statusCode: 404 });

    await harness.post(`/admin/pending-approvals/${uuid()}/approve`, owner.token).expect(404);
  });

  it('grants admin directly and tells only the other owner', async () => {
    const actor = await harness.signUp(Role.OWNER, true);
    const otherOwner = await harness.signUp(Role.OWNER, true);
    const target = await harness.signUp(Role.USER);

    await harness.post(`/admin/users/${target.userId}/admin`, actor.token).expect(204);

    // The change is audited like every other privileged action.
    expect(harness.rows('admin.admin.grant', target.userId)).toHaveLength(1);

    const forOther = notifications.rows.filter(
      (row) => row.userId === otherOwner.userId && row.kind === 'owner_sensitive_action',
    );
    const forActor = notifications.rows.filter((row) => row.userId === actor.userId);

    // One owner acted; the other one is told, and the actor is not told about
    // their own action.
    expect(forOther).toHaveLength(1);
    expect(forOther[0]?.params).toEqual({ action: 'admin_granted' });
    expect(forActor).toHaveLength(0);
    expect(JSON.stringify(forOther)).not.toContain(target.username);
  });

  it('revokes admin directly and notifies the other owner', async () => {
    const actor = await harness.signUp(Role.OWNER, true);
    const second = await harness.signUp(Role.OWNER, true);
    const others = [second.userId];
    const admin = await harness.signUp(Role.ADMIN, true);

    await harness.del(`/admin/users/${admin.userId}/admin`, actor.token).expect(204);

    const otherOwner = others[0];

    expect(harness.rows('admin.admin.revoke', admin.userId)).toHaveLength(1);
    expect(
      notifications.rows.filter(
        (row) => row.userId === otherOwner && row.params['action'] === 'admin_revoked',
      ),
    ).toHaveLength(1);
    expect(notifications.rows.filter((row) => row.userId === actor.userId)).toHaveLength(0);
  });

  it('still demands a fresh second factor for the dangerous action', async () => {
    const staleOwner = await harness.signUp(Role.OWNER, false);
    const target = await harness.signUp(Role.USER);

    const response = await harness.post(`/admin/users/${target.userId}/admin`, staleOwner.token);

    expect(response.status).toBe(403);
    expect(harness.rows('admin.admin.grant', target.userId)).toHaveLength(0);
    expect(notifications.rows).toHaveLength(0);
  });

  it('serves the audit trail to an owner and to nobody else', async () => {
    const owner = await harness.signUp(Role.OWNER, true);
    const admin = await harness.signUp(Role.ADMIN, true);
    const target = await harness.signUp(Role.USER);

    await harness.post(`/admin/users/${target.userId}/admin`, owner.token).expect(204);

    await server().get('/admin/audit').expect(401);
    await harness.get('/admin/audit', admin.token).expect(403);

    const page = await harness.get('/admin/audit', owner.token).expect(200);

    expect(page.headers['cache-control']).toBe('no-store');

    const row = (page.body.items as { action: string; targetId: string | null }[]).find(
      (item) => item.action === 'admin.admin.grant' && item.targetId === target.userId,
    );

    expect(row).toMatchObject({ actorId: owner.userId });
    // The allowlist carries no ip hash and no chain internals.
    expect(Object.keys(row ?? {}).sort()).toEqual([
      'action',
      'actorId',
      'actorRole',
      'createdAt',
      'id',
      'metadata',
      'requestId',
      'targetId',
      'targetType',
    ]);
  });

  it('refuses a malformed audit query with the generic 400', async () => {
    const owner = await harness.signUp(Role.OWNER, true);

    await harness.get('/admin/audit?limit=0', owner.token).expect(400);
    await harness.get('/admin/audit?limit=101', owner.token).expect(400);
    await harness.get('/admin/audit?unknown=1', owner.token).expect(400);
    await harness.get('/admin/audit?cursor=not-a-cursor', owner.token).expect(400);
  });
});
