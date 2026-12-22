import type { Prisma } from '@prisma/client';

import type { HeroSlidePatch } from './hero.dto';

/**
 * The storage seam behind the hero slides (stage 22).
 *
 * Two tables and one seam: a slide row is cheap metadata, a picture row is up to
 * four megabytes, and every read here decides which of the two it needs. Nothing
 * in this interface can touch another table, so the service never has to guess
 * what a query is allowed to reach.
 */

/** DI token so the Prisma implementation can be swapped in tests. */
export const HERO_SLIDE_REPOSITORY = Symbol('HERO_SLIDE_REPOSITORY');

/** One slide as the panel and the public list see it - never the bytes. */
export interface HeroSlideRecord {
  readonly id: string;
  readonly position: number;
  readonly title: string;
  readonly subtitle: string | null;
  readonly ctaLabel: string | null;
  readonly ctaHref: string | null;
  readonly countdownAt: Date | null;
  readonly enabled: boolean;
  readonly updatedAt: Date;
  /** Whether the picture row exists; the bytes are read by their own route. */
  readonly hasImage: boolean;
}

/** A new slide, already normalised by the wire gate. */
export interface HeroSlideInsert {
  readonly position: number;
  readonly title: string;
  readonly subtitle: string | null;
  readonly ctaLabel: string | null;
  readonly ctaHref: string | null;
  readonly countdownAt: Date | null;
  readonly enabled: boolean;
  readonly createdById: string;
}

/** One picture, ready to be written or served. */
export interface HeroImageRecord {
  readonly bytes: Buffer;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly updatedAt: Date;
}

export interface HeroSlideRepository {
  /** Every slide, oldest position first; the panel's list and the public list. */
  list(tx?: Prisma.TransactionClient): Promise<HeroSlideRecord[]>;

  /** One slide, or `null` when it does not exist. */
  find(id: string, tx?: Prisma.TransactionClient): Promise<HeroSlideRecord | null>;

  /** How many slides exist; the panel refuses the ninth. */
  count(tx?: Prisma.TransactionClient): Promise<number>;

  /** One past the last stored position. */
  nextPosition(tx?: Prisma.TransactionClient): Promise<number>;

  insert(input: HeroSlideInsert, tx?: Prisma.TransactionClient): Promise<HeroSlideRecord>;

  update(
    id: string,
    patch: HeroSlidePatch,
    tx?: Prisma.TransactionClient,
  ): Promise<HeroSlideRecord>;

  /** Removes the slide; its picture row follows through the foreign key. */
  remove(id: string, tx?: Prisma.TransactionClient): Promise<void>;

  /** Writes the complete order; every id in it must already belong to a slide. */
  setPositions(ids: readonly string[], tx?: Prisma.TransactionClient): Promise<void>;

  /** Creates or replaces the picture of one slide. */
  putImage(
    id: string,
    image: { bytes: Buffer; contentType: string; sha256: string },
    tx?: Prisma.TransactionClient,
  ): Promise<void>;

  /** Removes the picture; a slide without one falls back to the site's own art. */
  removeImage(id: string, tx?: Prisma.TransactionClient): Promise<void>;

  /** The picture of one slide for the public image route. */
  readImage(id: string): Promise<HeroImageRecord | null>;
}
