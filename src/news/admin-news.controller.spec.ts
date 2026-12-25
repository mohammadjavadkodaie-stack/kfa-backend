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
import type { NewsItemRow } from './news.repository';
import type { NewsService } from './news.service';
import { AdminNewsController } from './admin-news.controller';
import { detectNewsImageType, MAX_NEWS_IMAGE_BYTES, parseNewsImageBody } from './news-image.dto';

/**
 * The admin news routes at the controller seam: the route decorators, what the
 * controller hands the service, and the picture body gate.
 */

const ACTOR_ID = '11111111-1111-4111-8111-111111111111';

const ROW: NewsItemRow = {
  id: '66666666-6666-4666-8666-666666666666',
  publishedAt: new Date('2026-12-20T00:00:00.000Z'),
  titleFa: 'قهرمانی تیم KFA',
  summaryFa: null,
  bodyFa: 'متن کامل خبر.',
  titleEn: null,
  summaryEn: null,
  bodyEn: null,
  titleTr: null,
  summaryTr: null,
  bodyTr: null,
  titleAr: null,
  summaryAr: null,
  bodyAr: null,
  createdById: ACTOR_ID,
  updatedById: ACTOR_ID,
  createdAt: new Date('2026-12-20T10:00:00.000Z'),
  updatedAt: new Date('2026-12-20T10:00:00.000Z'),
  imageUpdatedAt: null,
};

const VALID_BODY = {
  publishedAt: '2026-12-20',
  titleFa: ROW.titleFa,
  bodyFa: ROW.bodyFa,
};

const request = {
  auth: { userId: ACTOR_ID, role: Role.ADMIN },
  id: 'req-news',
  ip: '203.0.113.9',
} as unknown as AuthenticatedRequest;

const ROUTES = ['list', 'get', 'create', 'update', 'remove', 'replaceImage', 'clearImage'] as const;
const WRITES = ['create', 'update', 'remove', 'replaceImage', 'clearImage'] as const;
const READS = ['list', 'get'] as const;

function createController() {
  const news = {
    list: jest.fn(async () => ({ items: [ROW], nextCursor: null })),
    get: jest.fn(async () => ROW),
    create: jest.fn(async () => ROW),
    update: jest.fn(async () => ROW),
    delete: jest.fn(async () => undefined),
    replaceImage: jest.fn(async () => ROW),
    clearImage: jest.fn(async () => ROW),
  };
  const controller = new AdminNewsController(news as unknown as NewsService);

  return { controller, news };
}

describe('AdminNewsController', () => {
  it.each(ROUTES)('%s is staff-only: ADMIN and OWNER, never USER or ATHLETE', (route) => {
    expect(Reflect.getMetadata(ROLES_KEY, AdminNewsController.prototype[route])).toEqual([
      Role.ADMIN,
      Role.OWNER,
    ]);
  });

  it.each(WRITES)('%s requires a step-up proof', (route) => {
    expect(Reflect.getMetadata(STEP_UP_REQUIRED_KEY, AdminNewsController.prototype[route])).toBe(
      true,
    );
  });

  it.each(READS)('%s is a read and needs no step-up proof', (route) => {
    expect(Reflect.getMetadata(STEP_UP_REQUIRED_KEY, AdminNewsController.prototype[route])).toBe(
      undefined,
    );
  });

  it('creates with the parsed item and the principal, never a body field', async () => {
    const { controller, news } = createController();

    await controller.create(VALID_BODY, request);

    expect(news.create).toHaveBeenCalledWith(
      expect.objectContaining({ titleFa: ROW.titleFa }),
      { id: ACTOR_ID, role: Role.ADMIN },
      { requestId: 'req-news', ip: '203.0.113.9' },
    );
  });

  it('refuses a create body with an undeclared key before the service runs', async () => {
    const { controller, news } = createController();

    await expect(
      controller.create({ ...VALID_BODY, createdById: ACTOR_ID }, request),
    ).rejects.toThrow(BadRequestException);
    expect(news.create).not.toHaveBeenCalled();
  });

  it('passes the path id and the parsed patch to the service', async () => {
    const { controller, news } = createController();

    await controller.update({ id: ROW.id }, { titleEn: 'New title' }, request);

    expect(news.update).toHaveBeenCalledWith(
      ROW.id,
      { titleEn: 'New title' },
      { id: ACTOR_ID, role: Role.ADMIN },
      { requestId: 'req-news', ip: '203.0.113.9' },
    );
  });

  it('reads the picture from the raw body and passes its detected type', async () => {
    const { controller, news } = createController();
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const uploadRequest = {
      ...request,
      body: bytes,
      headers: { 'content-type': 'image/jpeg' },
    } as unknown as AuthenticatedRequest;

    await controller.replaceImage({ id: ROW.id }, uploadRequest);

    expect(news.replaceImage).toHaveBeenCalledWith(
      ROW.id,
      { bytes, contentType: 'image/jpeg' },
      { id: ACTOR_ID, role: Role.ADMIN },
      { requestId: 'req-news', ip: '203.0.113.9' },
    );
  });

  it('clears the picture through the service', async () => {
    const { controller, news } = createController();

    await controller.clearImage({ id: ROW.id }, request);

    expect(news.clearImage).toHaveBeenCalledWith(
      ROW.id,
      { id: ACTOR_ID, role: Role.ADMIN },
      {
        requestId: 'req-news',
        ip: '203.0.113.9',
      },
    );
  });

  it('deletes through the service and returns nothing', async () => {
    const { controller, news } = createController();

    await expect(controller.remove({ id: ROW.id }, request)).resolves.toBeUndefined();
    expect(news.delete).toHaveBeenCalledWith(
      ROW.id,
      { id: ACTOR_ID, role: Role.ADMIN },
      {
        requestId: 'req-news',
        ip: '203.0.113.9',
      },
    );
  });

  it('passes the page window to the list and returns its page unchanged', async () => {
    const { controller, news } = createController();

    const page = await controller.list({ limit: 5, cursor: ROW.id });

    expect(news.list).toHaveBeenCalledWith(5, ROW.id);
    expect(page).toEqual({ items: [ROW], nextCursor: null });
  });
});

describe('news picture gate', () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

  it('names the three picture types by their first bytes', () => {
    expect(detectNewsImageType(JPEG)).toBe('image/jpeg');
    expect(detectNewsImageType(PNG)).toBe('image/png');
    expect(detectNewsImageType(Buffer.from('<svg></svg>'))).toBeNull();
  });

  it('accepts a matching declared type and refuses a disagreeing one', () => {
    expect(parseNewsImageBody({ body: PNG, headers: { 'content-type': 'image/png' } })).toEqual({
      bytes: PNG,
      contentType: 'image/png',
    });
    expect(() =>
      parseNewsImageBody({ body: PNG, headers: { 'content-type': 'image/jpeg' } }),
    ).toThrow(UnprocessableEntityException);
  });

  it('answers 400, 415 and 413 for the invalid bodies, and accepts one at the cap', () => {
    expect(() => parseNewsImageBody({ body: undefined, headers: {} })).toThrow(BadRequestException);
    expect(() => parseNewsImageBody({ body: Buffer.from('GIF89a......'), headers: {} })).toThrow(
      UnsupportedMediaTypeException,
    );

    const atCap = Buffer.concat([JPEG, Buffer.alloc(MAX_NEWS_IMAGE_BYTES - JPEG.length)]);

    expect(parseNewsImageBody({ body: atCap, headers: {} }).contentType).toBe('image/jpeg');
    expect(() =>
      parseNewsImageBody({ body: Buffer.concat([atCap, Buffer.from([0])]), headers: {} }),
    ).toThrow(PayloadTooLargeException);
  });
});
