import { Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';

import type { SiteLanguage } from '../../translations/translations.constants';
import { TranslationsService } from '../../translations/translations.service';
import type { WeightClass } from '../profile/athlete-profile.repository';
import {
  ATHLETE_RESUME_REPOSITORY,
  type ResumeHighlight,
  type AthleteResumeRepository,
  type ResumeRecord,
} from './athlete-resume.repository';

/**
 * The public resume of one athlete (stage 22).
 *
 * Only an APPROVED profile is visible: a draft, a pending submission and a
 * rejected one all answer the same generic 404, exactly like a missing id, so
 * the route never confirms that an unpublished profile exists.
 */

/** One result as the page receives it; `date` is a plain calendar day. */
export interface ResumeResultView {
  readonly date: string;
  readonly eventName: string;
  readonly weightClass: WeightClass | null;
  readonly placement: number | null;
  readonly points: number;
}

export interface AthleteResumeView {
  readonly athleteProfileId: string;
  readonly displayName: string;
  /** ISO 3166-1 alpha-2. */
  readonly country: string;
  readonly belt: string | null;
  readonly weightClass: WeightClass | null;
  readonly rank: number | null;
  readonly totalPoints: number | null;
  readonly wins: number;
  readonly losses: number;
  readonly medals: { readonly gold: number; readonly silver: number; readonly bronze: number };
  /** Only an approved profile is served, so this is always true. */
  readonly verified: boolean;
  readonly postCount: number;
  /** Stage 31: the approved main photo, served by `GET /public/photos/:id`. */
  readonly photoId: string | null;
  /** Stage 31: the resume lines that are not results, in display order. */
  readonly highlights: readonly string[];
  readonly followerCount: number;
  readonly followingCount: number;
  readonly bio: string | null;
  /** The handle alone; the page builds the Instagram address from it. */
  readonly instagram: string | null;
  readonly results: readonly ResumeResultView[];
  readonly updatedAt: string;
}

/** A medal is a placement on the podium; everything else counts for neither. */
function medalsOf(record: ResumeRecord): AthleteResumeView['medals'] {
  const count = (placement: number): number =>
    record.results.filter((result) => result.placement === placement).length;

  return { gold: count(1), silver: count(2), bronze: count(3) };
}

function toView(
  record: ResumeRecord,
  profile: { readonly bio: string | null; readonly belt: string | null },
  highlights: readonly ResumeHighlight[],
  results: readonly ResumeResultView[],
): AthleteResumeView {
  return {
    athleteProfileId: record.athleteProfileId,
    displayName: `${record.legalFirstName} ${record.legalLastName}`.trim(),
    country: record.nationality,
    belt: profile.belt,
    weightClass: record.weightClass,
    rank: record.rank,
    totalPoints: record.totalPoints,
    wins: record.wins,
    losses: record.losses,
    medals: medalsOf(record),
    verified: record.reviewStatus === 'APPROVED',
    postCount: record.postCount,
    photoId: record.photoId,
    highlights: highlights.map((line) => line.text),
    followerCount: record.followerCount,
    followingCount: record.followingCount,
    bio: profile.bio,
    instagram: record.instagramHandle,
    results,
    updatedAt: record.updatedAt.toISOString(),
  };
}

/** The results table of the resume, in the reader's language (stage 33). */
function resultViews(
  results: readonly {
    id: string;
    eventName: string;
    eventDate: Date;
    placement: number | null;
    weightClass: WeightClass | null;
    points: number;
  }[],
): ResumeResultView[] {
  return results.map((result) => ({
    date: result.eventDate.toISOString().slice(0, 10),
    eventName: result.eventName,
    weightClass: result.weightClass,
    placement: result.placement,
    points: result.points,
  }));
}

@Injectable()
export class AthleteResumeService {
  constructor(
    @Inject(ATHLETE_RESUME_REPOSITORY) private readonly repository: AthleteResumeRepository,
    /** Optional so a deployment without the translations module still reads. */
    @Optional() private readonly translations?: TranslationsService,
  ) {}

  /**
   * The public resume, or the generic 404.
   *
   * Stage 33: the headline, the belt, every highlight line and every event name
   * are printed in the reader's language when a translation exists, and in
   * Persian wherever it does not.
   */
  async read(athleteProfileId: string, locale: SiteLanguage = 'fa'): Promise<AthleteResumeView> {
    const record = await this.repository.read(athleteProfileId);

    if (record === null || record.reviewStatus !== 'APPROVED') throw new NotFoundException();

    const [profile, highlights, results] = await Promise.all([
      this.localizeRow(
        'athlete_profile',
        { bio: record.bio, belt: record.belt },
        record.athleteProfileId,
        locale,
      ),
      this.localizeRows('athlete_highlight', record.highlights, (line) => line.id, locale),
      this.localizeRows('competition_result', record.results, (result) => result.id, locale),
    ]);

    return toView(record, profile, highlights, resultViews(results));
  }

  private async localizeRow<T extends object>(
    entityType: 'athlete_profile',
    row: T,
    id: string,
    locale: SiteLanguage,
  ): Promise<T> {
    if (this.translations === undefined || locale === 'fa') return row;

    return this.translations.localizeRow(entityType, row, id, locale);
  }

  private async localizeRows<T extends object>(
    entityType: 'athlete_highlight' | 'competition_result',
    rows: readonly T[],
    idOf: (row: T) => string,
    locale: SiteLanguage,
  ): Promise<T[]> {
    if (this.translations === undefined || locale === 'fa') return [...rows];

    return this.translations.localizeRows(entityType, rows, idOf, locale);
  }
}
