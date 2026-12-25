import {
  BadRequestException,
  PayloadTooLargeException,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../auth/guards/auth.guard';
import { Role } from '../auth/roles';
import { STEP_UP_REQUIRED_KEY } from '../auth/totp/step-up.guard';
import type { KfaMemberRow } from './member.repository';
import type { MembersService } from './members.service';
import { AdminMembersController } from './admin-members.controller';
import {
  detectMemberPhotoType,
  MAX_MEMBER_PHOTO_BYTES,
  parseMemberPhotoBody,
} from './member-photo.dto';

/**
 * The admin member routes at the controller seam: the route decorators, what
 * the controller hands the service, and the portrait body gate.
 */

const ACTOR_ID = '11111111-1111-4111-8111-111111111111';

const ROW: KfaMemberRow = {
  id: '66666666-6666-4666-8666-666666666666',
  fullName: 'Nurettin Kaan Uçar',
  position: 1,
  roleFa: 'رئیس',
  roleEn: 'President',
  roleTr: 'Başkan',
  roleAr: 'الرئيس',
  bioFa: null,
  bioEn: null,
  bioTr: null,
  bioAr: null,
  createdById: ACTOR_ID,
  updatedById: ACTOR_ID,
  createdAt: new Date('2026-12-25T10:00:00.000Z'),
  updatedAt: new Date('2026-12-25T10:00:00.000Z'),
  photoUpdatedAt: null,
};

const VALID_BODY = { fullName: ROW.fullName, position: 1, roleFa: ROW.roleFa };

const request = {
  auth: { userId: ACTOR_ID, role: Role.ADMIN },
  id: 'req-members',
  ip: '203.0.113.9',
} as unknown as AuthenticatedRequest;

const ROUTES = ['list', 'get', 'create', 'update', 'remove', 'replacePhoto', 'clearPhoto'] as const;
const WRITES = ['create', 'update', 'remove', 'replacePhoto', 'clearPhoto'] as const;
const READS = ['list', 'get'] as const;

function createController() {
  const members = {
    list: jest.fn(async () => [ROW]),
    get: jest.fn(async () => ROW),
    create: jest.fn(async () => ROW),
    update: jest.fn(async () => ROW),
    delete: jest.fn(async () => undefined),
    replacePhoto: jest.fn(async () => ROW),
    clearPhoto: jest.fn(async () => ROW),
  };
  const controller = new AdminMembersController(members as unknown as MembersService);

  return { controller, members };
}

describe('AdminMembersController', () => {
  it.each(ROUTES)('%s is staff-only: ADMIN and OWNER, never USER or ATHLETE', (route) => {
    expect(Reflect.getMetadata(ROLES_KEY, AdminMembersController.prototype[route])).toEqual([
      Role.ADMIN,
      Role.OWNER,
    ]);
  });

  it.each(WRITES)('%s requires a step-up proof', (route) => {
    expect(Reflect.getMetadata(STEP_UP_REQUIRED_KEY, AdminMembersController.prototype[route])).toBe(
      true,
    );
  });

  it.each(READS)('%s is a read and needs no step-up proof', (route) => {
    expect(
      Reflect.getMetadata(STEP_UP_REQUIRED_KEY, AdminMembersController.prototype[route]),
    ).toBeUndefined();
  });

  it('lists the whole board and returns it as items', async () => {
    const { controller, members } = createController();

    await expect(controller.list()).resolves.toEqual({ items: [ROW] });
    expect(members.list).toHaveBeenCalledWith();
  });

  it('creates with the parsed member and the principal, never a body field', async () => {
    const { controller, members } = createController();

    await controller.create(VALID_BODY, request);

    expect(members.create).toHaveBeenCalledWith(
      expect.objectContaining({ fullName: ROW.fullName, position: 1, roleFa: ROW.roleFa }),
      { id: ACTOR_ID, role: Role.ADMIN },
      { requestId: 'req-members', ip: '203.0.113.9' },
    );
  });

  it('patches only the columns the body carried', async () => {
    const { controller, members } = createController();

    await controller.update({ id: ROW.id }, { position: 2 }, request);

    expect(members.update).toHaveBeenCalledWith(
      ROW.id,
      { position: 2 },
      { id: ACTOR_ID, role: Role.ADMIN },
      { requestId: 'req-members', ip: '203.0.113.9' },
    );
  });

  it('reads the portrait from the raw body and passes its detected type', async () => {
    const { controller, members } = createController();
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const uploadRequest = {
      ...request,
      body: bytes,
      headers: { 'content-type': 'image/jpeg' },
    } as unknown as AuthenticatedRequest;

    await controller.replacePhoto({ id: ROW.id }, uploadRequest);

    expect(members.replacePhoto).toHaveBeenCalledWith(
      ROW.id,
      { bytes, contentType: 'image/jpeg' },
      { id: ACTOR_ID, role: Role.ADMIN },
      { requestId: 'req-members', ip: '203.0.113.9' },
    );
  });

  it('clears the portrait through the service', async () => {
    const { controller, members } = createController();

    await controller.clearPhoto({ id: ROW.id }, request);

    expect(members.clearPhoto).toHaveBeenCalledWith(
      ROW.id,
      { id: ACTOR_ID, role: Role.ADMIN },
      { requestId: 'req-members', ip: '203.0.113.9' },
    );
  });

  it('deletes through the service and returns nothing', async () => {
    const { controller, members } = createController();

    await expect(controller.remove({ id: ROW.id }, request)).resolves.toBeUndefined();
    expect(members.delete).toHaveBeenCalledWith(
      ROW.id,
      { id: ACTOR_ID, role: Role.ADMIN },
      { requestId: 'req-members', ip: '203.0.113.9' },
    );
  });
});

describe('member portrait gate', () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

  it('names the three picture types by their first bytes', () => {
    expect(detectMemberPhotoType(JPEG)).toBe('image/jpeg');
    expect(detectMemberPhotoType(PNG)).toBe('image/png');
    expect(detectMemberPhotoType(Buffer.from('<svg></svg>'))).toBeNull();
  });

  it('accepts a matching declared type and refuses a disagreeing one', () => {
    expect(parseMemberPhotoBody({ body: PNG, headers: { 'content-type': 'image/png' } })).toEqual({
      bytes: PNG,
      contentType: 'image/png',
    });
    expect(() =>
      parseMemberPhotoBody({ body: PNG, headers: { 'content-type': 'image/jpeg' } }),
    ).toThrow(UnprocessableEntityException);
  });

  it('answers 400, 415 and 413 for the invalid bodies, and accepts one at the cap', () => {
    expect(() => parseMemberPhotoBody({ body: undefined, headers: {} })).toThrow(
      BadRequestException,
    );
    expect(() => parseMemberPhotoBody({ body: Buffer.from('GIF89a......'), headers: {} })).toThrow(
      UnsupportedMediaTypeException,
    );

    const atCap = Buffer.concat([JPEG, Buffer.alloc(MAX_MEMBER_PHOTO_BYTES - JPEG.length)]);

    expect(parseMemberPhotoBody({ body: atCap, headers: {} }).contentType).toBe('image/jpeg');
    expect(() =>
      parseMemberPhotoBody({ body: Buffer.concat([atCap, Buffer.from([0])]), headers: {} }),
    ).toThrow(PayloadTooLargeException);
  });
});
