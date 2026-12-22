import type { Prisma } from '@prisma/client';

import type { WeightClass } from '../athlete/profile/athlete-profile.repository';

/**
 * The storage seam behind the season-champion card (stage 23).
 *
 * Two reads and one row: the card is one athlete, so nothing here can touch a
 * second champion. The profile facts are read from the profile's own rows - the
 * name, the ranking, the approved photo and the podium placements - so the card
 * never duplicates what the resume already owns.
 */

/** DI token so the Prisma implementation can be swapped in tests. */
export const SEASON_CHAMPION_REPOSITORY = Symbol('SEASON_CHAMPION_REPOSITORY');

/** The one row the table holds; the migration pins the primary key to it. */
export const SEASON_CHAMPION_SLOT = 1;

/** The review states a profile can hold, as the column stores them. */
export type ChampionReviewStatus = 'DRAFT' | 'PENDING' | 'APPROVED' | 'REJECTED';

/** The podium count the card prints. */
export interface ChampionMedals {
  readonly gold: number;
  readonly silver: number;
  readonly bronze: number;
}

/** Everything about the chosen athlete the card and the picker need. */
export interface ChampionProfileRecord {
  readonly athleteProfileId: string;
  readonly legalFirstName: string;
  readonly legalLastName: string;
  readonly nationality: string;
  readonly belt: string | null;
  readonly weightClass: WeightClass | null;
  readonly reviewStatus: ChampionReviewStatus;
  readonly rank: number | null;
  readonly totalPoints: number | null;
  readonly medals: ChampionMedals;
  /** Id of the newest APPROVED photo, or `null` while the athlete has none. */
  readonly photoId: string | null;
}

/** The champion row with the profile it points at. */
export interface SeasonChampionRecord {
  readonly headline: string;
  readonly enabled: boolean;
  readonly updatedAt: Date;
  readonly profile: ChampionProfileRecord;
}

/** What one save writes; the actor is stored so the audit row has a counterpart. */
export interface SeasonChampionWrite {
  readonly athleteProfileId: string;
  readonly headline: string;
  readonly enabled: boolean;
  readonly updatedById: string;
}

export interface SeasonChampionRepository {
  /** The one row, or `null` while the panel has never picked a champion. */
  read(tx?: Prisma.TransactionClient): Promise<SeasonChampionRecord | null>;

  /** Creates or replaces the one row; never a second one. */
  write(input: SeasonChampionWrite, tx?: Prisma.TransactionClient): Promise<SeasonChampionRecord>;

  /** Removes the one row; clearing a table that is already empty is not an error. */
  clear(tx?: Prisma.TransactionClient): Promise<void>;

  /** One profile with the facts the card needs, or `null` for an unknown id. */
  readProfile(
    athleteProfileId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<ChampionProfileRecord | null>;

  /**
   * Approved profiles whose name matches every token of the query, newest first.
   * `null` means "no filter": the picker's opening page.
   */
  searchApproved(
    query: string | null,
    limit: number,
    tx?: Prisma.TransactionClient,
  ): Promise<ChampionProfileRecord[]>;
}
