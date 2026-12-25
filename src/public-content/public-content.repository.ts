/**
 * Persistence boundary for the public content reads (stage 24).
 *
 * Read-only by construction: nothing here writes a row. Every query carries the
 * APPROVED predicate (or reads a public table) so a draft, a pending or a
 * rejected profile never appears in a standings row or a directory card, even
 * when a stale ranking row is still stored.
 */
import type {
  StandingsAgeGroup,
  StandingsGender,
  StandingsWeightClass,
} from './public-content.constants';

/** DI token so the Prisma implementation can be swapped in tests. */
export const PUBLIC_CONTENT_REPOSITORY = Symbol('PUBLIC_CONTENT_REPOSITORY');

export interface PublicEventRow {
  readonly id: string;
  readonly name: string;
  readonly city: string;
  readonly country: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly status: 'OPEN' | 'FULL';
}

export interface PublicStatsRow {
  readonly countries: number;
  readonly athletes: string;
  readonly weightClasses: number;
  readonly prizePool: string;
}

/** One stored standings row, with the profile facts the public page prints. */
export interface PublicStandingsRow {
  readonly athleteProfileId: string;
  readonly rank: number;
  readonly previousRank: number | null;
  readonly totalPoints: number;
  readonly legalFirstName: string;
  readonly legalLastName: string;
  readonly country: string;
  readonly weightClass: StandingsWeightClass;
  readonly gender: StandingsGender;
  readonly dateOfBirth: Date;
}

/** One directory card: the same row, without the facts the card does not show. */
export interface PublicAthleteRow {
  readonly athleteProfileId: string;
  readonly legalFirstName: string;
  readonly legalLastName: string;
  readonly country: string;
  readonly rank: number;
  readonly weightClass: StandingsWeightClass;
  readonly gender: StandingsGender;
  /** Stage 31: the profile's approved main photo, when it has one. */
  readonly photoId: string | null;
}

/** The filters the standings and the directory share. */
export interface StandingsFilter {
  readonly q?: string;
  readonly weightClass?: StandingsWeightClass;
  readonly ageGroup?: StandingsAgeGroup;
  readonly gender?: StandingsGender;
}

export interface AthletesFilter {
  readonly q?: string;
  readonly country?: string;
  readonly weightClass?: StandingsWeightClass;
  readonly gender?: StandingsGender;
}

export interface PublicContentRepository {
  /** At most `limit + 1` rows, so the service can tell whether a page follows. */
  listEvents(
    limit: number,
    cursor: string | undefined,
    status: 'OPEN' | 'FULL' | undefined,
  ): Promise<PublicEventRow[]>;

  readStats(): Promise<PublicStatsRow | null>;

  /** Entries matching the standings filters, before the page is cut out. */
  countStandings(filter: StandingsFilter, today: Date): Promise<number>;

  /** One page of the standings, best rank first. */
  listStandings(
    filter: StandingsFilter,
    today: Date,
    skip: number,
    take: number,
  ): Promise<PublicStandingsRow[]>;

  /** At most `limit + 1` directory cards, best rank first. */
  listAthletes(
    filter: AthletesFilter,
    limit: number,
    cursor: string | undefined,
  ): Promise<PublicAthleteRow[]>;

  /** Entries matching the directory filters, before paging. */
  countAthletes(filter: AthletesFilter): Promise<number>;

  /** Distinct ISO alpha-2 countries of the directory, alphabetical. */
  listCountries(): Promise<string[]>;
}
