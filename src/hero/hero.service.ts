import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PinoLogger } from 'nestjs-pino';

import { AuditService } from '../audit/audit.service';
import type { PolicySubject } from '../auth/policy/access-policy';
import type { AccessPolicyContext } from '../auth/policy/access-policy.service';
import { PrismaService } from '../database/prisma.service';
import type { SiteLanguage } from '../translations/translations.constants';
import { TranslationsService } from '../translations/translations.service';
import { MAX_HERO_SLIDES } from './hero.constants';
import type { HeroImageUpload, HeroSlideInput, HeroSlidePatch } from './hero.dto';
import {
  HERO_SLIDE_REPOSITORY,
  type HeroImageRecord,
  type HeroSlideRecord,
  type HeroSlideRepository,
} from './hero.repository';

/** The closed set of audit actions this feature writes. */
export const HERO_AUDIT_ACTIONS = {
  CREATED: 'hero.slide.created',
  UPDATED: 'hero.slide.updated',
  DELETED: 'hero.slide.deleted',
  IMAGE_CHANGED: 'hero.slide.image-changed',
  REORDERED: 'hero.slides.reordered',
} as const;

/** Every audit row of this feature names one slide. */
const HERO_TARGET_TYPE = 'hero-slide';

/** Where the picture of a slide is served from; the page prefixes the API base. */
export const HERO_IMAGE_PATH_PREFIX = '/public/hero/slides';

/**
 * One slide as the panel and the home page receive it.
 *
 * `imageUrl` is a path on this API, not an address: the frontend builds the full
 * URL from its own base, so the row never carries a host that a deployment could
 * get wrong. `countdownAt` is an ISO instant; the browser formats it and counts
 * down locally, so the clock of the server never has to be trusted.
 */
export interface HeroSlideView {
  readonly id: string;
  /** Its place in the carousel; the list is already sent in this order. */
  readonly position: number;
  readonly title: string;
  readonly subtitle: string | null;
  readonly ctaLabel: string | null;
  readonly ctaHref: string | null;
  readonly countdownAt: string | null;
  readonly enabled: boolean;
  readonly imageUrl: string | null;
  readonly updatedAt: string;
}

function toView(record: HeroSlideRecord): HeroSlideView {
  return {
    id: record.id,
    position: record.position,
    title: record.title,
    subtitle: record.subtitle,
    ctaLabel: record.ctaLabel,
    ctaHref: record.ctaHref,
    countdownAt: record.countdownAt === null ? null : record.countdownAt.toISOString(),
    enabled: record.enabled,
    imageUrl: record.hasImage ? `${HERO_IMAGE_PATH_PREFIX}/${record.id}/image` : null,
    updatedAt: record.updatedAt.toISOString(),
  };
}

/** The bytes of one picture, as the public route serves them. */
export interface HeroImageBytes {
  readonly bytes: Buffer;
  readonly contentType: string;
  readonly sha256: string;
}

/**
 * The slides of the home page hero (stage 22).
 *
 * Reading is one query: the public route asks for the enabled slides in
 * position order, the panel for all of them. Writing is always one transaction
 * that holds both the change and its audit row - a slide whose actor was not
 * recorded must not exist, so a failing audit rolls the change back and answers
 * 503.
 */
@Injectable()
export class HeroService {
  constructor(
    @Inject(HERO_SLIDE_REPOSITORY) private readonly repository: HeroSlideRepository,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
    @Optional() private readonly logger?: PinoLogger,
    /** Optional so a deployment without the translations module still reads. */
    @Optional() private readonly translations?: TranslationsService,
  ) {}

  /**
   * What the home page shows: enabled slides only, in the admin's order.
   *
   * Stage 33: a slide's title, subtitle and button label are printed in the
   * reader's language when a translation exists, in Persian otherwise.
   */
  async publicSlides(locale: SiteLanguage = 'fa'): Promise<HeroSlideView[]> {
    const rows = await this.repository.list();
    const slides = rows.filter((row) => row.enabled).map(toView);

    if (this.translations === undefined || locale === 'fa') return slides;

    return this.translations.localizeRows('hero_slide', slides, (slide) => slide.id, locale);
  }

  /** What the panel shows: every slide, including the hidden ones. */
  async adminSlides(): Promise<HeroSlideView[]> {
    const rows = await this.repository.list();

    return rows.map(toView);
  }

  /**
   * Adds a slide at the end of the order.
   *
   * The count and the insert share a transaction so two admins pressing "add"
   * at the same moment cannot both see room for the last slot; the ninth slide
   * is refused with the generic 400 rather than a fifth row nobody can see.
   */
  async create(
    input: HeroSlideInput,
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<HeroSlideView> {
    return this.transaction(async (tx) => {
      const count = await this.repository.count(tx);

      if (count >= MAX_HERO_SLIDES) throw new BadRequestException();

      const position = await this.repository.nextPosition(tx);
      const row = await this.repository.insert({ ...input, position, createdById: actor.id }, tx);

      await this.record(
        HERO_AUDIT_ACTIONS.CREATED,
        row.id,
        actor,
        context,
        { enabled: row.enabled },
        tx,
      );

      return toView(row);
    });
  }

  /**
   * Edits one slide.
   *
   * The button pair is checked against the merged row, because a request may
   * send only the label or only the address. An edit that would leave half a
   * button behind is refused before anything is written.
   */
  async update(
    id: string,
    patch: HeroSlidePatch,
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<HeroSlideView> {
    return this.transaction(async (tx) => {
      const current = await this.repository.find(id, tx);

      if (current === null) throw new NotFoundException();

      const label = patch.ctaLabel === undefined ? current.ctaLabel : patch.ctaLabel;
      const href = patch.ctaHref === undefined ? current.ctaHref : patch.ctaHref;

      if ((label === null) !== (href === null)) throw new BadRequestException();

      const row = await this.repository.update(id, patch, tx);

      await this.record(
        HERO_AUDIT_ACTIONS.UPDATED,
        id,
        actor,
        context,
        { enabled: row.enabled },
        tx,
      );

      return toView(row);
    });
  }

  /** Replaces the picture of one slide; the old bytes are overwritten in place. */
  async replaceImage(
    id: string,
    upload: HeroImageUpload,
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<HeroSlideView> {
    return this.transaction(async (tx) => {
      const current = await this.repository.find(id, tx);

      if (current === null) throw new NotFoundException();

      const sha256 = createHash('sha256').update(upload.bytes).digest('hex');

      await this.repository.putImage(
        id,
        { bytes: upload.bytes, contentType: upload.contentType, sha256 },
        tx,
      );

      await this.record(
        HERO_AUDIT_ACTIONS.IMAGE_CHANGED,
        id,
        actor,
        context,
        { contentType: upload.contentType, sizeBytes: upload.bytes.length },
        tx,
      );

      const row = await this.repository.find(id, tx);

      if (row === null) throw new ServiceUnavailableException();

      return toView(row);
    });
  }

  /** Removes the picture; the slide keeps its text and falls back to the site art. */
  async clearImage(
    id: string,
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<HeroSlideView> {
    return this.transaction(async (tx) => {
      const current = await this.repository.find(id, tx);

      if (current === null) throw new NotFoundException();

      await this.repository.removeImage(id, tx);
      await this.record(
        HERO_AUDIT_ACTIONS.IMAGE_CHANGED,
        id,
        actor,
        context,
        { removed: true },
        tx,
      );

      const row = await this.repository.find(id, tx);

      if (row === null) throw new ServiceUnavailableException();

      return toView(row);
    });
  }

  /**
   * Writes the complete order.
   *
   * The list has to name every slide exactly once: a partial list would leave
   * the rest at their old positions, which is not an order a person meant. The
   * positions are rewritten as 0..n-1, so the stored order is always dense.
   */
  async reorder(
    ids: readonly string[],
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<HeroSlideView[]> {
    return this.transaction(async (tx) => {
      const rows = await this.repository.list(tx);
      const stored = rows.map((row) => row.id);

      if (stored.length !== ids.length || !ids.every((id) => stored.includes(id))) {
        throw new BadRequestException();
      }

      await this.repository.setPositions(ids, tx);
      await this.record(
        HERO_AUDIT_ACTIONS.REORDERED,
        'hero-slides',
        actor,
        context,
        {
          count: ids.length,
        },
        tx,
      );

      const reordered = await this.repository.list(tx);

      return reordered.map(toView);
    });
  }

  /** Deletes one slide and its picture. */
  async remove(id: string, actor: PolicySubject, context: AccessPolicyContext): Promise<void> {
    await this.transaction(async (tx) => {
      const current = await this.repository.find(id, tx);

      if (current === null) throw new NotFoundException();

      // The audit row goes first: the delete cascades its picture away, and a
      // trail that survives the row is the point.
      await this.record(HERO_AUDIT_ACTIONS.DELETED, id, actor, context, {}, tx);
      await this.repository.remove(id, tx);
    });
  }

  /** The picture of one slide, or `null` when it has none. */
  async image(id: string): Promise<HeroImageBytes | null> {
    const row = await this.repository.readImage(id);

    return row === null
      ? null
      : { bytes: row.bytes, contentType: row.contentType, sha256: row.sha256 };
  }

  /**
   * Writes one audit row inside the caller's transaction; a failure rolls the
   * change back and answers 503 rather than leaving a silent edit behind.
   */
  private async record(
    action: string,
    targetId: string,
    actor: PolicySubject,
    context: AccessPolicyContext,
    metadata: Record<string, unknown>,
    tx: Prisma.TransactionClient | undefined,
  ): Promise<void> {
    try {
      await this.audit.record(
        {
          action,
          actorId: actor.id,
          actorRole: String(actor.role),
          targetType: HERO_TARGET_TYPE,
          targetId,
          requestId: context.requestId,
          ip: context.ip,
          metadata,
        },
        tx,
      );
    } catch {
      this.logger?.warn({ requestId: context.requestId, action }, 'hero slide audit failed');

      throw new ServiceUnavailableException();
    }
  }

  /** One transaction for every write, with the same budget the live switch uses. */
  private transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(work, { maxWait: 5_000, timeout: 10_000 });
  }
}
