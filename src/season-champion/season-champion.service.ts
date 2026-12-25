import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PinoLogger } from 'nestjs-pino';

import type { WeightClass } from '../athlete/profile/athlete-profile.repository';
import { AuditService } from '../audit/audit.service';
import type { PolicySubject } from '../auth/policy/access-policy';
import type { AccessPolicyContext } from '../auth/policy/access-policy.service';
import { PrismaService } from '../database/prisma.service';
import {
  SEASON_CHAMPION_ENTITY_ID,
  type SiteLanguage,
} from '../translations/translations.constants';
import { TranslationsService } from '../translations/translations.service';
import { CHAMPION_SEARCH_LIMIT } from './season-champion.constants';
import type { ChampionSaveInput } from './season-champion.dto';
import {
  SEASON_CHAMPION_REPOSITORY,
  type ChampionMedals,
  type ChampionProfileRecord,
  type ChampionReviewStatus,
  type SeasonChampionRecord,
  type SeasonChampionRepository,
} from './season-champion.repository';

/** The closed set of audit actions this feature writes. */
export const SEASON_CHAMPION_AUDIT_ACTIONS = {
  SAVED: 'season-champion.saved',
  CLEARED: 'season-champion.cleared',
} as const;

/** Every audit row of this feature names the one card. */
const CHAMPION_TARGET_TYPE = 'season-champion';
const CHAMPION_TARGET_ID = 'season-champion';

/** Where the photo of the champion is served from; the page prefixes the API base. */
export const CHAMPION_PHOTO_PATH_PREFIX = '/public/photos';

/**
 * The card as the home page receives it.
 *
 * `photoUrl` is a path on this API, never an address, so a deployment cannot end
 * up with a stored host. The facts are the profile's own: the page prints them
 * with its translated labels and never re-derives a medal.
 */
export interface PublicSeasonChampionView {
  readonly athleteProfileId: string;
  readonly displayName: string;
  readonly country: string;
  readonly headline: string;
  readonly belt: string | null;
  readonly weightClass: WeightClass | null;
  readonly rank: number | null;
  readonly totalPoints: number | null;
  readonly medals: ChampionMedals;
  readonly photoUrl: string | null;
  readonly updatedAt: string;
}

/**
 * The card as the panel receives it: the public fields plus the switch and the
 * profile's review state, so an admin whose champion was later rejected can see
 * why the card is not on the page.
 */
export interface AdminSeasonChampionView extends PublicSeasonChampionView {
  readonly enabled: boolean;
  readonly reviewStatus: ChampionReviewStatus;
}

/** One row of the athlete picker. */
export interface ChampionCandidateView {
  readonly athleteProfileId: string;
  readonly displayName: string;
  readonly country: string;
  readonly belt: string | null;
  readonly weightClass: WeightClass | null;
  readonly rank: number | null;
  readonly totalPoints: number | null;
  readonly medals: ChampionMedals;
  readonly photoUrl: string | null;
}

function displayNameOf(profile: ChampionProfileRecord): string {
  return `${profile.legalFirstName} ${profile.legalLastName}`.trim();
}

function photoUrlOf(profile: ChampionProfileRecord): string | null {
  return profile.photoId === null
    ? null
    : `${CHAMPION_PHOTO_PATH_PREFIX}/${encodeURIComponent(profile.photoId)}`;
}

function toCandidate(profile: ChampionProfileRecord): ChampionCandidateView {
  return {
    athleteProfileId: profile.athleteProfileId,
    displayName: displayNameOf(profile),
    country: profile.nationality,
    belt: profile.belt,
    weightClass: profile.weightClass,
    rank: profile.rank,
    totalPoints: profile.totalPoints,
    medals: profile.medals,
    photoUrl: photoUrlOf(profile),
  };
}

function toPublicView(record: SeasonChampionRecord): PublicSeasonChampionView {
  return {
    ...toCandidate(record.profile),
    headline: record.headline,
    updatedAt: record.updatedAt.toISOString(),
  };
}

function toAdminView(record: SeasonChampionRecord): AdminSeasonChampionView {
  return {
    ...toPublicView(record),
    enabled: record.enabled,
    reviewStatus: record.profile.reviewStatus,
  };
}

/**
 * The one season-champion card (stage 23).
 *
 * Reading is one query with its profile facts. Writing is one transaction that
 * holds both the row and its audit row - a champion whose actor was not recorded
 * must not exist, so a failing audit rolls the change back and answers 503.
 *
 * The public answer is the card only when three things agree: the panel switched
 * it on, the row exists and the athlete's profile is still approved. Anything
 * less reads as "no champion", which is exactly the section the home page omits.
 */
@Injectable()
export class SeasonChampionService {
  constructor(
    @Inject(SEASON_CHAMPION_REPOSITORY) private readonly repository: SeasonChampionRepository,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
    @Optional() private readonly logger?: PinoLogger,
    /** Optional so a deployment without the translations module still reads. */
    @Optional() private readonly translations?: TranslationsService,
  ) {}

  /**
   * The card the home page shows, or `null` when there is none to show.
   *
   * Stage 33: the headline is printed in the reader's language when the panel
   * translated it, in Persian otherwise.
   */
  async publicChampion(locale: SiteLanguage = 'fa'): Promise<PublicSeasonChampionView | null> {
    const record = await this.repository.read();

    if (record === null || !record.enabled) return null;
    if (record.profile.reviewStatus !== 'APPROVED') return null;

    const view = toPublicView(record);

    if (this.translations === undefined || locale === 'fa') return view;

    return this.translations.localizeRow(
      'season_champion',
      view,
      SEASON_CHAMPION_ENTITY_ID,
      locale,
    );
  }

  /** The panel's answer: the row even while hidden or waiting for a review. */
  async adminChampion(): Promise<AdminSeasonChampionView | null> {
    const record = await this.repository.read();

    return record === null ? null : toAdminView(record);
  }

  /** Approved athletes for the picker, matching every word of the query. */
  async searchAthletes(query: string | null): Promise<ChampionCandidateView[]> {
    const rows = await this.repository.searchApproved(query, CHAMPION_SEARCH_LIMIT);

    return rows.map(toCandidate);
  }

  /**
   * Picks the champion (or replaces the previous one).
   *
   * Only an approved profile may be held up: the resume it links to is the
   * public one, and a draft or a rejected profile answers 404 there. The check
   * runs inside the transaction, so a profile removed between the picker and the
   * save cannot be stored.
   */
  async save(
    input: ChampionSaveInput,
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<AdminSeasonChampionView> {
    return this.transaction(async (tx) => {
      const profile = await this.repository.readProfile(input.athleteProfileId, tx);

      if (profile === null) throw new NotFoundException();
      if (profile.reviewStatus !== 'APPROVED') throw new BadRequestException();

      const record = await this.repository.write(
        {
          athleteProfileId: input.athleteProfileId,
          headline: input.headline,
          enabled: input.enabled,
          updatedById: actor.id,
        },
        tx,
      );

      await this.record(
        SEASON_CHAMPION_AUDIT_ACTIONS.SAVED,
        actor,
        context,
        {
          athleteProfileId: input.athleteProfileId,
          enabled: input.enabled,
        },
        tx,
      );

      return toAdminView(record);
    });
  }

  /** Removes the card; the home page then simply omits the section. */
  async clear(actor: PolicySubject, context: AccessPolicyContext): Promise<void> {
    await this.transaction(async (tx) => {
      const already = await this.repository.read(tx);

      if (already === null) throw new NotFoundException();

      await this.record(SEASON_CHAMPION_AUDIT_ACTIONS.CLEARED, actor, context, {}, tx);
      await this.repository.clear(tx);
    });
  }

  /**
   * Writes one audit row inside the caller's transaction; a failure rolls the
   * change back and answers 503 rather than leaving a silent edit behind.
   */
  private async record(
    action: string,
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
          targetType: CHAMPION_TARGET_TYPE,
          targetId: CHAMPION_TARGET_ID,
          requestId: context.requestId,
          ip: context.ip,
          metadata,
        },
        tx,
      );
    } catch {
      this.logger?.warn({ requestId: context.requestId, action }, 'season champion audit failed');

      throw new ServiceUnavailableException();
    }
  }

  /** One transaction for every write, with the same budget the live switch uses. */
  private transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(work, { maxWait: 5_000, timeout: 10_000 });
  }
}
