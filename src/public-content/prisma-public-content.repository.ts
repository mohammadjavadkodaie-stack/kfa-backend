import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  STANDINGS_WEIGHT_CLASSES,
  birthRangeOf,
  type StandingsAgeGroup,
  type StandingsGender,
  type StandingsWeightClass,
} from './public-content.constants';
import type {
  AthletesFilter,
  PublicAthleteRow,
  PublicContentRepository,
  PublicEventRow,
  PublicStandingsRow,
  PublicStatsRow,
  StandingsFilter,
} from './public-content.repository';

/** The columns a public event row may carry; nothing else is selected. */
const EVENT_FIELDS = {
  id: true,
  name: true,
  city: true,
  country: true,
  startsAt: true,
  endsAt: true,
  status: true,
} as const;

const STATS_FIELDS = {
  countries: true,
  athletes: true,
  weightClasses: true,
  prizePool: true,
} as const;

const PROFILE_FIELDS = {
  legalFirstName: true,
  legalLastName: true,
  nationality: true,
  weightClass: true,
  gender: true,
} as const;

const STANDINGS_FIELDS = {
  athleteProfileId: true,
  rank: true,
  previousRank: true,
  totalPoints: true,
  athleteProfile: { select: { ...PROFILE_FIELDS, dateOfBirth: true } },
} as const;

const ATHLETE_FIELDS = {
  athleteProfileId: true,
  rank: true,
  athleteProfile: {
    select: {
      ...PROFILE_FIELDS,
      // Stage 31: the one approved main photo, for the directory portrait.
      photos: {
        where: { isMain: true, status: 'APPROVED' },
        take: 1,
        select: { id: true },
      },
    },
  },
} as const;

type StandingsModel = Prisma.AthleteRankingGetPayload<{ select: typeof STANDINGS_FIELDS }>;
type AthleteModel = Prisma.AthleteRankingGetPayload<{ select: typeof ATHLETE_FIELDS }>;

/**
 * The predicate every standings and directory query shares: only an approved
 * profile whose weight class and gender are inside the public vocabulary. A
 * profile outside the vocabulary is a staff data-entry question, not a row the
 * public page could print, so it is left out instead of being coerced.
 */
function approvedWhere(): Prisma.AthleteProfileWhereInput {
  return {
    reviewStatus: 'APPROVED',
    weightClass: { in: [...STANDINGS_WEIGHT_CLASSES] },
    gender: { in: ['MALE', 'FEMALE'] },
  };
}

/** Every word of the search has to appear in the first or the last name. */
function nameWhere(q: string | undefined): Prisma.AthleteProfileWhereInput {
  if (q === undefined) return {};

  const words = q.split(/\s+/).filter((word) => word !== '');

  return {
    AND: words.map((word) => ({
      OR: [
        { legalFirstName: { contains: word, mode: 'insensitive' as const } },
        { legalLastName: { contains: word, mode: 'insensitive' as const } },
      ],
    })),
  };
}

function genderValue(gender: StandingsGender): 'MALE' | 'FEMALE' {
  return gender === 'male' ? 'MALE' : 'FEMALE';
}

function birthWhere(ageGroup: StandingsAgeGroup, today: Date): Prisma.DateTimeFilter {
  const range = birthRangeOf(ageGroup, today);

  return {
    ...(range.after === undefined ? {} : { gt: range.after }),
    ...(range.onOrBefore === undefined ? {} : { lte: range.onOrBefore }),
  };
}

/**
 * The WHERE of one standings page: the shared approval predicate plus whichever
 * filters are on. Kept in one function so the rows and the count can never be
 * built from two different predicates.
 */
function standingsWhere(filter: StandingsFilter, today: Date): Prisma.AthleteRankingWhereInput {
  const profile: Prisma.AthleteProfileWhereInput = {
    ...approvedWhere(),
    ...nameWhere(filter.q),
    ...(filter.weightClass === undefined ? {} : { weightClass: filter.weightClass }),
    ...(filter.gender === undefined ? {} : { gender: genderValue(filter.gender) }),
    ...(filter.ageGroup === undefined ? {} : { dateOfBirth: birthWhere(filter.ageGroup, today) }),
  };

  return { athleteProfile: profile };
}

function athletesWhere(filter: AthletesFilter): Prisma.AthleteRankingWhereInput {
  const profile: Prisma.AthleteProfileWhereInput = {
    ...approvedWhere(),
    ...nameWhere(filter.q),
    ...(filter.country === undefined ? {} : { nationality: filter.country }),
    ...(filter.weightClass === undefined ? {} : { weightClass: filter.weightClass }),
    ...(filter.gender === undefined ? {} : { gender: genderValue(filter.gender) }),
  };

  return { athleteProfile: profile };
}

@Injectable()
export class PrismaPublicContentRepository implements PublicContentRepository {
  constructor(private readonly prisma: PrismaService) {}

  async listEvents(
    limit: number,
    cursor: string | undefined,
    status: 'OPEN' | 'FULL' | undefined,
  ): Promise<PublicEventRow[]> {
    const where: Prisma.SiteEventWhereInput = {
      ...(status === undefined ? {} : { status }),
    };

    if (cursor !== undefined) {
      // Keyset on (startsAt, id): the cursor row has to exist first, and an id
      // that does not exist ends the list instead of restarting it.
      const anchor = await this.prisma.siteEvent.findUnique({
        where: { id: cursor },
        select: { id: true, startsAt: true },
      });

      if (anchor === null) return [];

      where.OR = [
        { startsAt: { gt: anchor.startsAt } },
        { startsAt: anchor.startsAt, id: { gt: anchor.id } },
      ];
    }

    return this.prisma.siteEvent.findMany({
      where,
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: limit + 1,
      select: EVENT_FIELDS,
    });
  }

  async readStats(): Promise<PublicStatsRow | null> {
    return this.prisma.siteStats.findUnique({ where: { slot: 1 }, select: STATS_FIELDS });
  }

  async countStandings(filter: StandingsFilter, today: Date): Promise<number> {
    return this.prisma.athleteRanking.count({ where: standingsWhere(filter, today) });
  }

  async listStandings(
    filter: StandingsFilter,
    today: Date,
    skip: number,
    take: number,
  ): Promise<PublicStandingsRow[]> {
    const rows = await this.prisma.athleteRanking.findMany({
      where: standingsWhere(filter, today),
      orderBy: [{ rank: 'asc' }, { athleteProfileId: 'asc' }],
      skip,
      take,
      select: STANDINGS_FIELDS,
    });

    return rows.map(toStandingsRow);
  }

  async listAthletes(
    filter: AthletesFilter,
    limit: number,
    cursor: string | undefined,
  ): Promise<PublicAthleteRow[]> {
    const base = athletesWhere(filter);
    const where: Prisma.AthleteRankingWhereInput =
      cursor === undefined ? base : { AND: [base, await this.afterCursor(cursor)] };

    const rows = await this.prisma.athleteRanking.findMany({
      where,
      orderBy: [{ rank: 'asc' }, { athleteProfileId: 'asc' }],
      take: limit + 1,
      select: ATHLETE_FIELDS,
    });

    return rows.map(toAthleteRow);
  }

  async countAthletes(filter: AthletesFilter): Promise<number> {
    return this.prisma.athleteRanking.count({ where: athletesWhere(filter) });
  }

  async listCountries(): Promise<string[]> {
    const rows = await this.prisma.athleteProfile.findMany({
      where: approvedWhere(),
      select: { nationality: true },
      distinct: ['nationality'],
      orderBy: { nationality: 'asc' },
    });

    return rows.map((row) => row.nationality);
  }

  /**
   * The keyset bound that follows one directory card: the next rows are those
   * with a worse (higher) rank, or the same rank and a higher profile id. An
   * unknown cursor is the empty bound, so it returns nothing rather than
   * restarting the list.
   */
  private async afterCursor(cursor: string): Promise<Prisma.AthleteRankingWhereInput> {
    const anchor = await this.prisma.athleteRanking.findUnique({
      where: { athleteProfileId: cursor },
      select: { athleteProfileId: true, rank: true },
    });

    if (anchor === null) return { athleteProfileId: { in: [] } };

    return {
      OR: [
        { rank: { gt: anchor.rank } },
        { rank: anchor.rank, athleteProfileId: { gt: anchor.athleteProfileId } },
      ],
    };
  }
}

function toStandingsRow(row: StandingsModel): PublicStandingsRow {
  return {
    athleteProfileId: row.athleteProfileId,
    rank: row.rank,
    previousRank: row.previousRank,
    totalPoints: row.totalPoints,
    legalFirstName: row.athleteProfile.legalFirstName,
    legalLastName: row.athleteProfile.legalLastName,
    country: row.athleteProfile.nationality,
    // The WHERE clause keeps both inside the public vocabulary, so the casts
    // cannot hide a value the page would not know how to print.
    weightClass: row.athleteProfile.weightClass as StandingsWeightClass,
    gender: row.athleteProfile.gender === 'MALE' ? 'male' : 'female',
    dateOfBirth: row.athleteProfile.dateOfBirth,
  };
}

function toAthleteRow(row: AthleteModel): PublicAthleteRow {
  return {
    athleteProfileId: row.athleteProfileId,
    legalFirstName: row.athleteProfile.legalFirstName,
    legalLastName: row.athleteProfile.legalLastName,
    country: row.athleteProfile.nationality,
    rank: row.rank,
    weightClass: row.athleteProfile.weightClass as StandingsWeightClass,
    gender: row.athleteProfile.gender === 'MALE' ? 'male' : 'female',
    photoId: row.athleteProfile.photos[0]?.id ?? null,
  };
}
