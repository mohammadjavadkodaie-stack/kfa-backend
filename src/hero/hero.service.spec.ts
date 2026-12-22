import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import type { PinoLogger } from 'nestjs-pino';

import type { AuditService } from '../audit/audit.service';
import type { PolicySubject } from '../auth/policy/access-policy';
import { Role } from '../auth/roles';
import type { PrismaService } from '../database/prisma.service';
import { MAX_HERO_SLIDES } from './hero.constants';
import type { HeroSlidePatch } from './hero.dto';
import type {
  HeroImageRecord,
  HeroSlideInsert,
  HeroSlideRecord,
  HeroSlideRepository,
} from './hero.repository';
import { HERO_AUDIT_ACTIONS, HeroService } from './hero.service';

const ACTOR: PolicySubject = { id: '11111111-1111-4111-8111-111111111111', role: Role.ADMIN };
const CONTEXT = { requestId: 'req-1', ip: '203.0.113.9' };
const NOW = new Date('2026-12-12T10:00:00.000Z');

function uuid(n: number): string {
  const tail = String(n).padStart(12, '0');
  return `00000000-0000-4000-8000-${tail}`;
}

/** An in-memory stand-in for the two tables; the specs drive the service only. */
class FakeRepository implements HeroSlideRepository {
  rows: HeroSlideRecord[] = [];
  images = new Map<string, HeroImageRecord>();
  lastTx: unknown = 'none';

  list(): Promise<HeroSlideRecord[]> {
    return Promise.resolve([...this.rows].sort((a, b) => a.position - b.position));
  }

  find(id: string): Promise<HeroSlideRecord | null> {
    return Promise.resolve(this.rows.find((row) => row.id === id) ?? null);
  }

  count(): Promise<number> {
    return Promise.resolve(this.rows.length);
  }

  nextPosition(): Promise<number> {
    return Promise.resolve(
      this.rows.length === 0 ? 0 : Math.max(...this.rows.map((row) => row.position)) + 1,
    );
  }

  insert(input: HeroSlideInsert, tx?: unknown): Promise<HeroSlideRecord> {
    this.lastTx = tx ?? 'none';
    const row: HeroSlideRecord = {
      id: uuid(this.rows.length + 1),
      position: input.position,
      title: input.title,
      subtitle: input.subtitle,
      ctaLabel: input.ctaLabel,
      ctaHref: input.ctaHref,
      countdownAt: input.countdownAt,
      enabled: input.enabled,
      updatedAt: NOW,
      hasImage: false,
    };
    this.rows.push(row);
    return Promise.resolve(row);
  }

  update(id: string, patch: HeroSlidePatch, tx?: unknown): Promise<HeroSlideRecord> {
    this.lastTx = tx ?? 'none';
    const index = this.rows.findIndex((row) => row.id === id);
    const next = { ...this.rows[index]!, ...patch, updatedAt: NOW } as HeroSlideRecord;
    this.rows[index] = next;
    return Promise.resolve(next);
  }

  remove(id: string): Promise<void> {
    this.rows = this.rows.filter((row) => row.id !== id);
    this.images.delete(id);
    return Promise.resolve();
  }

  setPositions(ids: readonly string[]): Promise<void> {
    this.rows = this.rows.map((row) => ({ ...row, position: ids.indexOf(row.id) }));
    return Promise.resolve();
  }

  putImage(
    id: string,
    image: { bytes: Buffer; contentType: string; sha256: string },
  ): Promise<void> {
    this.images.set(id, { ...image, sizeBytes: image.bytes.length, updatedAt: NOW });
    this.rows = this.rows.map((row) => (row.id === id ? { ...row, hasImage: true } : row));
    return Promise.resolve();
  }

  removeImage(id: string): Promise<void> {
    this.images.delete(id);
    this.rows = this.rows.map((row) => (row.id === id ? { ...row, hasImage: false } : row));
    return Promise.resolve();
  }

  readImage(id: string): Promise<HeroImageRecord | null> {
    return Promise.resolve(this.images.get(id) ?? null);
  }
}

const TX = { marker: 'tx' };

function build(options: { auditFails?: boolean } = {}) {
  const repository = new FakeRepository();
  const record = options.auditFails
    ? jest.fn().mockRejectedValue(new Error('audit store is down'))
    : jest.fn().mockResolvedValue({});
  const transaction = jest.fn((run: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
    run(TX as unknown as Prisma.TransactionClient),
  );
  const service = new HeroService(
    repository,
    { record } as unknown as AuditService,
    { $transaction: transaction } as unknown as PrismaService,
    { warn: jest.fn() } as unknown as PinoLogger,
  );

  return { repository, record, transaction, service };
}

function row(overrides: Partial<HeroSlideRecord> = {}): HeroSlideRecord {
  return {
    id: uuid(1),
    position: 0,
    title: 'مسابقات قهرمانی',
    subtitle: null,
    ctaLabel: null,
    ctaHref: null,
    countdownAt: null,
    enabled: true,
    updatedAt: NOW,
    hasImage: false,
    ...overrides,
  };
}

describe('HeroService', () => {
  describe('reading', () => {
    it('shows only enabled slides in position order', async () => {
      const x = build();
      x.repository.rows = [
        row({ id: uuid(2), position: 1, enabled: false }),
        row({ id: uuid(1), position: 0 }),
      ];

      const slides = await x.service.publicSlides();

      expect(slides.map((slide) => slide.id)).toEqual([uuid(1)]);
    });

    it('gives the panel every slide, hidden ones included', async () => {
      const x = build();
      x.repository.rows = [row({ enabled: false })];

      await expect(x.service.adminSlides()).resolves.toHaveLength(1);
    });

    it('points at the picture only when one is stored', async () => {
      const x = build();
      x.repository.rows = [
        row({ id: uuid(1), hasImage: true }),
        row({ id: uuid(2), position: 1, hasImage: false }),
      ];

      const slides = await x.service.adminSlides();

      expect(slides[0]?.imageUrl).toBe(`/public/hero/slides/${uuid(1)}/image`);
      expect(slides[1]?.imageUrl).toBeNull();
    });
  });

  describe('create', () => {
    it('appends the slide and records who added it', async () => {
      const x = build();
      x.repository.rows = [row({ position: 0 })];

      const created = await x.service.create(
        {
          title: 'تیتر تازه',
          subtitle: null,
          ctaLabel: null,
          ctaHref: null,
          countdownAt: null,
          enabled: true,
        },
        ACTOR,
        CONTEXT,
      );

      expect(created.position).toBe(1);
      expect(created.title).toBe('تیتر تازه');
      expect(x.repository.lastTx).toBe(TX);
      expect(x.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: HERO_AUDIT_ACTIONS.CREATED,
          targetId: created.id,
          actorId: ACTOR.id,
        }),
        TX,
      );
    });

    it('refuses the slide past the cap', async () => {
      const x = build();
      x.repository.rows = Array.from({ length: MAX_HERO_SLIDES }, (_, index) =>
        row({ id: uuid(index + 1), position: index }),
      );

      await expect(
        x.service.create(
          {
            title: 'یکی بیشتر',
            subtitle: null,
            ctaLabel: null,
            ctaHref: null,
            countdownAt: null,
            enabled: true,
          },
          ACTOR,
          CONTEXT,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(x.record).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('checks the button pair against the stored row', async () => {
      const x = build();
      x.repository.rows = [row({ ctaLabel: 'رنکینگ', ctaHref: '/ranking' })];

      await expect(
        x.service.update(uuid(1), { ctaLabel: null }, ACTOR, CONTEXT),
      ).rejects.toBeInstanceOf(BadRequestException);

      const updated = await x.service.update(uuid(1), { title: 'تیتر نو' }, ACTOR, CONTEXT);

      expect(updated.title).toBe('تیتر نو');
    });

    it('answers 404 for an unknown slide', async () => {
      const x = build();

      await expect(
        x.service.update(uuid(9), { title: 'x' }, ACTOR, CONTEXT),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('pictures', () => {
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01]);

    it('stores the digest of the bytes and records the change', async () => {
      const x = build();
      x.repository.rows = [row()];

      const updated = await x.service.replaceImage(
        uuid(1),
        { bytes, contentType: 'image/jpeg' },
        ACTOR,
        CONTEXT,
      );

      expect(updated.imageUrl).toBe(`/public/hero/slides/${uuid(1)}/image`);
      expect(x.repository.images.get(uuid(1))?.sha256).toBe(
        createHash('sha256').update(bytes).digest('hex'),
      );
      expect(x.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: HERO_AUDIT_ACTIONS.IMAGE_CHANGED }),
        TX,
      );
    });

    it('serves the bytes and the digest, and drops them on clear', async () => {
      const x = build();
      x.repository.rows = [row()];
      await x.service.replaceImage(uuid(1), { bytes, contentType: 'image/jpeg' }, ACTOR, CONTEXT);

      await expect(x.service.image(uuid(1))).resolves.toEqual({
        bytes,
        contentType: 'image/jpeg',
        sha256: createHash('sha256').update(bytes).digest('hex'),
      });

      await x.service.clearImage(uuid(1), ACTOR, CONTEXT);

      await expect(x.service.image(uuid(1))).resolves.toBeNull();
    });

    it('answers 404 when the slide does not exist', async () => {
      const x = build();

      await expect(
        x.service.replaceImage(uuid(9), { bytes, contentType: 'image/jpeg' }, ACTOR, CONTEXT),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(x.service.clearImage(uuid(9), ACTOR, CONTEXT)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('reorder', () => {
    it('writes the complete order', async () => {
      const x = build();
      x.repository.rows = [row({ id: uuid(1), position: 0 }), row({ id: uuid(2), position: 1 })];

      const slides = await x.service.reorder([uuid(2), uuid(1)], ACTOR, CONTEXT);

      expect(slides.map((slide) => slide.id)).toEqual([uuid(2), uuid(1)]);
      expect(x.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: HERO_AUDIT_ACTIONS.REORDERED }),
        TX,
      );
    });

    it('refuses a partial list', async () => {
      const x = build();
      x.repository.rows = [row({ id: uuid(1), position: 0 }), row({ id: uuid(2), position: 1 })];

      await expect(x.service.reorder([uuid(1)], ACTOR, CONTEXT)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });

  describe('remove', () => {
    it('records the delete before the row goes', async () => {
      const x = build();
      x.repository.rows = [row()];

      await x.service.remove(uuid(1), ACTOR, CONTEXT);

      expect(x.repository.rows).toHaveLength(0);
      expect(x.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: HERO_AUDIT_ACTIONS.DELETED, targetId: uuid(1) }),
        TX,
      );
    });

    it('answers 404 for an unknown slide', async () => {
      const x = build();

      await expect(x.service.remove(uuid(9), ACTOR, CONTEXT)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('audit failure', () => {
    it('answers 503 and leaves the write to the transaction rollback', async () => {
      const x = build({ auditFails: true });
      x.repository.rows = [row()];

      await expect(
        x.service.update(uuid(1), { title: 'x' }, ACTOR, CONTEXT),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    });
  });
});
