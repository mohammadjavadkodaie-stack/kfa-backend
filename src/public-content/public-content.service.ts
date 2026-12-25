import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  STANDINGS_AGE_GROUPS,
  STANDINGS_GENDERS,
  STANDINGS_WEIGHT_CLASSES,
  ageGroupOf,
  type StandingsAgeGroup,
  type StandingsGender,
  type StandingsWeightClass,
} from './public-content.constants';
import type {
  PublicAthletesQuery,
  PublicEventsQuery,
  PublicStandingsQuery,
} from './public-content.dto';
import {
  PUBLIC_CONTENT_REPOSITORY,
  type PublicContentRepository,
  type PublicEventRow,
  type PublicStandingsRow,
} from './public-content.repository';

/** One calendar event, exactly as it leaves the API. Dates are plain days. */
export interface PublicEventItem {
  readonly id: string;
  readonly name: string;
  readonly city: string;
  readonly country: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly status: 'OPEN' | 'FULL';
}

export interface PublicEventPage {
  readonly items: PublicEventItem[];
  /** `null` on the last page; otherwise the id of the next page's anchor. */
  readonly nextCursor: string | null;
}

/** The four numbers of the home stats bar. */
export interface PublicStatsView {
  readonly countries: number;
  readonly athletes: string;
  readonly weightClasses: number;
  readonly prizePool: string;
}

/** One standings row: the derived numbers plus the public profile facts. */
export interface PublicStandingsItem {
  readonly id: string;
  readonly rank: number;
  readonly previousRank: number | null;
  readonly name: string;
  /** ISO 3166-1 alpha-2. */
  readonly country: string;
  readonly points: number;
  readonly weightClass: StandingsWeightClass;
  readonly ageGroup: StandingsAgeGroup;
  readonly gender: StandingsGender;
}

export interface PublicStandingsPage {
  readonly rows: PublicStandingsItem[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}

/** One directory card. */
export interface PublicAthleteItem {
  readonly athleteProfileId: string;
  readonly displayName: string;
  readonly country: string;
  readonly rank: number;
  readonly weightClass: StandingsWeightClass;
  readonly gender: StandingsGender;
  /** Stage 31: the profile's approved main photo, when it has one. */
  readonly photoId: string | null;
}

export interface PublicAthletePage {
  readonly items: PublicAthleteItem[];
  readonly nextCursor: string | null;
  /** Entries matching the filters, before the cursor page was cut out. */
  readonly total: number;
}

/** The filter vocabulary, so the pages never hard-code a second copy of it. */
export interface PublicStandingsCategories {
  readonly weightClasses: readonly StandingsWeightClass[];
  readonly ageGroups: readonly StandingsAgeGroup[];
  readonly genders: readonly StandingsGender[];
}

/** A date column leaves the API as its calendar day, `YYYY-MM-DD`. */
function isoDay(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function displayName(first: string, last: string): string {
  return `${first} ${last}`.trim();
}

function toEventItem(row: PublicEventRow): PublicEventItem {
  return {
    id: row.id,
    name: row.name,
    city: row.city,
    country: row.country,
    startsAt: isoDay(row.startsAt),
    endsAt: isoDay(row.endsAt),
    status: row.status,
  };
}

function toStandingsItem(row: PublicStandingsRow, today: Date): PublicStandingsItem {
  return {
    id: row.athleteProfileId,
    rank: row.rank,
    previousRank: row.previousRank,
    name: displayName(row.legalFirstName, row.legalLastName),
    country: row.country,
    points: row.totalPoints,
    weightClass: row.weightClass,
    // Derived, never stored: a birthday moves the row without a write.
    ageGroup: ageGroupOf(row.dateOfBirth, today),
    gender: row.gender,
  };
}

/**
 * The read-only public content (stage 24): the calendar, the stats bar, the
 * standings and the athlete directory.
 *
 * No write, no audit, no identity: every answer is assembled field by field, so
 * an extra column can never leak through this surface by accident. The APPROVED
 * predicate lives in the repository, so a profile that was un-approved vanishes
 * on the next read.
 */
@Injectable()
export class PublicContentService {
  constructor(
    @Inject(PUBLIC_CONTENT_REPOSITORY) private readonly repository: PublicContentRepository,
  ) {}

  /** One cursor page of the calendar, soonest first. */
  async events(query: PublicEventsQuery): Promise<PublicEventPage> {
    const limit = query.limit;
    const rows = await this.repository.listEvents(limit, query.cursor, query.status);
    const items = rows.slice(0, limit).map(toEventItem);
    const last = items[items.length - 1];

    return {
      items,
      // The extra row was read but never returned: it only proves a page follows.
      nextCursor: rows.length > limit && last !== undefined ? last.id : null,
    };
  }

  /** The stats bar; the row always exists (the migration inserts it). */
  async stats(): Promise<PublicStatsView> {
    const row = await this.repository.readStats();

    if (row === null) throw new NotFoundException();

    return {
      countries: row.countries,
      athletes: row.athletes,
      weightClasses: row.weightClasses,
      prizePool: row.prizePool,
    };
  }

  /** The vocabulary the filters and the columns speak. */
  categories(): PublicStandingsCategories {
    return {
      weightClasses: STANDINGS_WEIGHT_CLASSES,
      ageGroups: STANDINGS_AGE_GROUPS,
      genders: STANDINGS_GENDERS,
    };
  }

  /**
   * One numbered page of the standings. The page is clamped to the last one, so
   * an out-of-range `?page=` shows the tail instead of an empty table. `today`
   * is the clock the age groups are measured against; it is a parameter only so
   * a test can pin a birthday.
   */
  async standings(
    query: PublicStandingsQuery,
    today: Date = new Date(),
  ): Promise<PublicStandingsPage> {
    const pageSize = query.pageSize;
    const filter = {
      ...(query.q === undefined ? {} : { q: query.q }),
      ...(query.weightClass === undefined ? {} : { weightClass: query.weightClass }),
      ...(query.ageGroup === undefined ? {} : { ageGroup: query.ageGroup }),
      ...(query.gender === undefined ? {} : { gender: query.gender }),
    };
    const total = await this.repository.countStandings(filter, today);
    const lastPage = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(query.page, lastPage);
    const rows = await this.repository.listStandings(
      filter,
      today,
      (page - 1) * pageSize,
      pageSize,
    );

    return {
      rows: rows.map((row) => toStandingsItem(row, today)),
      total,
      page,
      pageSize,
    };
  }

  /** One cursor page of the directory, best rank first. */
  async athletes(query: PublicAthletesQuery): Promise<PublicAthletePage> {
    const filter = {
      ...(query.q === undefined ? {} : { q: query.q }),
      ...(query.country === undefined ? {} : { country: query.country }),
      ...(query.weightClass === undefined ? {} : { weightClass: query.weightClass }),
      ...(query.gender === undefined ? {} : { gender: query.gender }),
    };
    const limit = query.limit;
    const [rows, total] = await Promise.all([
      this.repository.listAthletes(filter, limit, query.cursor),
      this.repository.countAthletes(filter),
    ]);
    const items = rows.slice(0, limit).map((row) => ({
      athleteProfileId: row.athleteProfileId,
      displayName: displayName(row.legalFirstName, row.legalLastName),
      country: row.country,
      rank: row.rank,
      weightClass: row.weightClass,
      gender: row.gender,
      photoId: row.photoId,
    }));
    const last = items[items.length - 1];

    return {
      items,
      nextCursor: rows.length > limit && last !== undefined ? last.athleteProfileId : null,
      total,
    };
  }

  /** The distinct countries of the directory, for its country filter. */
  countries(): Promise<string[]> {
    return this.repository.listCountries();
  }
}
