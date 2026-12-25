import { BadRequestException } from '@nestjs/common';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../auth/guards/auth.guard';
import { Role } from '../auth/roles';
import { STEP_UP_REQUIRED_KEY } from '../auth/totp/step-up.guard';
import type { AdminYoutubeState, YoutubeService, YoutubeSyncResult } from './youtube.service';
import { AdminYoutubeController } from './admin-youtube.controller';

/**
 * The admin channel routes at the controller seam: the route decorators, and
 * what the controller hands the service.
 */

const ACTOR_ID = '11111111-1111-4111-8111-111111111111';
const CHANNEL_ID = 'UCLLxN3B9zZoYy2d0KcNpARg';

const STATE: AdminYoutubeState = {
  handle: 'KFAFightArena',
  channelId: CHANNEL_ID,
  channelUrl: 'https://www.youtube.com/@KFAFightArena',
  lastSyncedAt: null,
  updatedAt: new Date('2026-12-25T10:00:00.000Z'),
};

const SYNC: YoutubeSyncResult = {
  scanned: 3,
  added: 2,
  skipped: 1,
  lastSyncedAt: new Date('2026-12-25T10:05:00.000Z'),
};

const request = {
  auth: { userId: ACTOR_ID, role: Role.ADMIN },
  id: 'req-youtube',
  ip: '203.0.113.9',
} as unknown as AuthenticatedRequest;

const ROUTES = ['read', 'update', 'sync'] as const;
const WRITES = ['update', 'sync'] as const;

function createController() {
  const youtube = {
    adminState: jest.fn(async () => STATE),
    setChannel: jest.fn(async () => STATE),
    syncNow: jest.fn(async () => SYNC),
  };
  const controller = new AdminYoutubeController(youtube as unknown as YoutubeService);

  return { controller, youtube };
}

describe('AdminYoutubeController', () => {
  it.each(ROUTES)('%s is staff-only: ADMIN and OWNER, never USER or ATHLETE', (route) => {
    const handler = AdminYoutubeController.prototype[route];

    expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual([Role.ADMIN, Role.OWNER]);
  });

  it.each(WRITES)('%s requires a step-up proof', (route) => {
    expect(Reflect.getMetadata(STEP_UP_REQUIRED_KEY, AdminYoutubeController.prototype[route])).toBe(
      true,
    );
  });

  it('keeps the read out of step-up', () => {
    expect(Reflect.getMetadata(STEP_UP_REQUIRED_KEY, AdminYoutubeController.prototype.read)).toBe(
      undefined,
    );
  });

  it('returns the state the service reads', async () => {
    const { controller } = createController();

    await expect(controller.read()).resolves.toEqual(STATE);
  });

  it('connects with the parsed target and the principal, never a body field', async () => {
    const { controller, youtube } = createController();

    await controller.update({ channel: '@KFAFightArena' }, request);

    expect(youtube.setChannel).toHaveBeenCalledWith(
      { kind: 'handle', handle: 'KFAFightArena' },
      { id: ACTOR_ID, role: Role.ADMIN },
      { requestId: 'req-youtube', ip: '203.0.113.9' },
    );
  });

  it('refuses a channel body with an undeclared key before the service runs', async () => {
    const { controller, youtube } = createController();

    await expect(
      controller.update({ channel: '@KFAFightArena', channelId: CHANNEL_ID }, request),
    ).rejects.toThrow(BadRequestException);
    expect(youtube.setChannel).not.toHaveBeenCalled();
  });

  it('syncs through the service with the principal and the request facts', async () => {
    const { controller, youtube } = createController();

    await expect(controller.sync(request)).resolves.toEqual(SYNC);
    expect(youtube.syncNow).toHaveBeenCalledWith(
      { id: ACTOR_ID, role: Role.ADMIN },
      { requestId: 'req-youtube', ip: '203.0.113.9' },
    );
  });
});
