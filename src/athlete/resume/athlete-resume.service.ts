import { Inject, Injectable, NotFoundException } from '@nestjs/common';

import type { WeightClass } from '../profile/athlete-profile.repository';
import {
  ATHLETE_RESUME_REPOSITORY,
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

function toView(record: ResumeRecord): AthleteResumeView {
  return {
    athleteProfileId: record.athleteProfileId,
    displayName: `${record.legalFirstName} ${record.legalLastName}`.trim(),
    country: record.nationality,
    belt: record.belt,
    weightClass: record.weightClass,
    rank: record.rank,
    totalPoints: record.totalPoints,
    wins: record.wins,
    losses: record.losses,
    medals: medalsOf(record),
    verified: record.reviewStatus === 'APPROVED',
    postCount: record.postCount,
    photoId: record.photoId,
    highlights: record.highlights,
    followerCount: record.followerCount,
    followingCount: record.followingCount,
    bio: record.bio,
    instagram: record.instagramHandle,
    results: record.results.map((result) => ({
      date: result.eventDate.toISOString().slice(0, 10),
      eventName: result.eventName,
      weightClass: result.weightClass,
      placement: result.placement,
      points: result.points,
    })),
    updatedAt: record.updatedAt.toISOString(),
  };
}

@Injectable()
export class AthleteResumeService {
  constructor(
    @Inject(ATHLETE_RESUME_REPOSITORY) private readonly repository: AthleteResumeRepository,
  ) {}

  /** The public resume, or the generic 404. */
  async read(athleteProfileId: string): Promise<AthleteResumeView> {
    const record = await this.repository.read(athleteProfileId);

    if (record === null || record.reviewStatus !== 'APPROVED') throw new NotFoundException();

    return toView(record);
  }
}
