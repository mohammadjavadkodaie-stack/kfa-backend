import type { WeightClass } from '../profile/athlete-profile.repository';

/**
 * The read-only seam behind the public athlete resume.
 *
 * One query answers everything the page prints: the profile facts, the derived
 * ranking row, the medal counts over the approved results and the counters. The
 * interface has no write at all - the resume is assembled from rows other
 * features own.
 */

/** DI token so the Prisma implementation can be swapped in tests. */
export const ATHLETE_RESUME_REPOSITORY = Symbol('ATHLETE_RESUME_REPOSITORY');

/** One stored result, as the resume lists it. */
export interface ResumeResult {
  /** The row id: a translation hangs on it (stage 33). */
  readonly id: string;
  readonly eventName: string;
  readonly eventDate: Date;
  readonly points: number;
  readonly placement: number | null;
  readonly weightClass: WeightClass | null;
}

/** One stored highlight line; the id is where its translation hangs (stage 33). */
export interface ResumeHighlight {
  readonly id: string;
  readonly text: string;
}

/** Everything the endpoint needs about one profile. */
export interface ResumeRecord {
  readonly athleteProfileId: string;
  readonly legalFirstName: string;
  readonly legalLastName: string;
  readonly nationality: string;
  readonly belt: string | null;
  readonly weightClass: WeightClass | null;
  readonly bio: string | null;
  readonly instagramHandle: string | null;
  readonly wins: number;
  readonly losses: number;
  readonly reviewStatus: 'DRAFT' | 'PENDING' | 'APPROVED' | 'REJECTED';
  readonly updatedAt: Date;
  readonly rank: number | null;
  readonly totalPoints: number | null;
  readonly postCount: number;
  /** Stage 31: the approved main photo of the profile, or null without one. */
  readonly photoId: string | null;
  /** Stage 31: the resume lines that are not results, in display order. */
  readonly highlights: readonly ResumeHighlight[];
  readonly followerCount: number;
  readonly followingCount: number;
  readonly results: readonly ResumeResult[];
}

export interface AthleteResumeRepository {
  /** The profile with everything the page needs, or `null` when no such id exists. */
  read(athleteProfileId: string): Promise<ResumeRecord | null>;
}
