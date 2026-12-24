import { BadRequestException } from '@nestjs/common';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../auth/guards/auth.guard';
import { Role } from '../auth/roles';
import { STEP_UP_REQUIRED_KEY } from '../auth/totp/step-up.guard';
import type { ArchiveVideoRow } from './archive.repository';
import type { ArchiveService } from './archive.service';
import { AdminArchiveController } from './admin-archive.controller';

/**
 * The admin archive routes at the controller seam: the route decorators, and
 * what the controller hands the service.
 */

const ACTOR_ID = '11111111-1111-4111-8111-111111111111';

const ROW: ArchiveVideoRow = {
  id: '44444444-4444-4444-8444-444444444444',
  videoId: 'dQw4w9WgXcQ',
  title: 'Final: KFA Championship 2026',
  description: null,
  eventDate: new Date('2026-05-04T00:00:00.000Z'),
  createdById: ACTOR_ID,
  updatedById: ACTOR_ID,
  createdAt: new Date('2026-05-05T10:00:00.000Z'),
  updatedAt: new Date('2026-05-05T10:00:00.000Z'),
};

const VALID_BODY = {
  title: ROW.title,
  videoUrl: `https://www.youtube.com/watch?v=${ROW.videoId}`,
  eventDate: '2026-05-04',
};

const request = {
  auth: { userId: ACTOR_ID, role: Role.ADMIN },
  id: 'req-archive',
  ip: '203.0.113.9',
} as unknown as AuthenticatedRequest;

const ROUTES = ['list', 'create', 'update', 'remove'] as const;
const WRITES = ['create', 'update', 'remove'] as const;

function createController() {
  const archive = {
    list: jest.fn(async () => ({ items: [ROW], nextCursor: null })),
    create: jest.fn(async () => ROW),
    update: jest.fn(async () => ROW),
    delete: jest.fn(async () => undefined),
  };
  const controller = new AdminArchiveController(archive as unknown as ArchiveService);

  return { controller, archive };
}

describe('AdminArchiveController', () => {
  it.each(ROUTES)('%s is staff-only: ADMIN and OWNER, never USER or ATHLETE', (route) => {
    const handler = AdminArchiveController.prototype[route];

    expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual([Role.ADMIN, Role.OWNER]);
  });

  it.each(WRITES)('%s requires a step-up proof', (route) => {
    expect(Reflect.getMetadata(STEP_UP_REQUIRED_KEY, AdminArchiveController.prototype[route])).toBe(
      true,
    );
  });

  it('keeps the list out of step-up', () => {
    expect(Reflect.getMetadata(STEP_UP_REQUIRED_KEY, AdminArchiveController.prototype.list)).toBe(
      undefined,
    );
  });

  it('creates with the parsed id and the principal, never a body field', async () => {
    const { controller, archive } = createController();

    await controller.create(VALID_BODY, request);

    expect(archive.create).toHaveBeenCalledWith(
      expect.objectContaining({ videoId: ROW.videoId, title: ROW.title }),
      { id: ACTOR_ID, role: Role.ADMIN },
      { requestId: 'req-archive', ip: '203.0.113.9' },
    );
  });

  it('refuses a create body with an undeclared key before the service runs', async () => {
    const { controller, archive } = createController();

    await expect(
      controller.create({ ...VALID_BODY, createdById: ACTOR_ID }, request),
    ).rejects.toThrow(BadRequestException);
    expect(archive.create).not.toHaveBeenCalled();
  });

  it('passes the path id and the parsed patch to the service', async () => {
    const { controller, archive } = createController();

    await controller.update({ id: ROW.id }, { title: 'Yeni Başlık' }, request);

    expect(archive.update).toHaveBeenCalledWith(
      ROW.id,
      { title: 'Yeni Başlık' },
      { id: ACTOR_ID, role: Role.ADMIN },
      { requestId: 'req-archive', ip: '203.0.113.9' },
    );
  });

  it('deletes through the service and returns nothing', async () => {
    const { controller, archive } = createController();

    await expect(controller.remove({ id: ROW.id }, request)).resolves.toBeUndefined();
    expect(archive.delete).toHaveBeenCalledWith(
      ROW.id,
      { id: ACTOR_ID, role: Role.ADMIN },
      {
        requestId: 'req-archive',
        ip: '203.0.113.9',
      },
    );
  });

  it('passes the page window to the list and returns its page unchanged', async () => {
    const { controller, archive } = createController();

    const page = await controller.list({ limit: 5, cursor: ROW.id });

    expect(archive.list).toHaveBeenCalledWith(5, ROW.id);
    expect(page).toEqual({ items: [ROW], nextCursor: null });
  });
});
