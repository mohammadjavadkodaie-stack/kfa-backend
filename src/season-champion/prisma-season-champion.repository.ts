import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import type { WeightClass } from '../athlete/profile/athlete-profile.repository';
import { PrismaService } from '../database/prisma.service';
import {
  SEASON_CHAMPION_SLOT,
  type ChampionMedals,
  type ChampionProfileRecord,
  type ChampionReviewStatus,
  type SeasonChampionRecord,
  type SeasonChampionRepository,
  type SeasonChampionWrite,
} from './season-champion.repository';

/** The columns a profile fact read needs; a photo is reduced to its id. */
const PROFILE_FIELDS = {
  id: true,
  legalFirstName: true,
  legalLastName: true,
  nationality: true,
  belt: true,
  weightClass: true,
  reviewStatus: true,
  ranking: { select: { rank: true, totalPoints: true } },
  // Only the podium counts are printed, so the placements are the whole read:
  // a resume carries a handful of results, never a page of them.
  competitionResults: { select: { placement: true } },
  photos: {
    where: { status: 'APPROVED' },
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: { id: true },
  },
} as const;

/** The champion row with its profile; the bytes of the photo stay in their table. */
const CHAMPION_FIELDS = {
  headline: true,
  enabled: true,
  updatedAt: true,
  athleteProfile: { select: PROFILE_FIELDS },
} as const;

type ProfileRow = {
  id: string;
  legalFirstName: string;
  legalLastName: string;
  nationality: string;
  belt: string | null;
  weightClass: string | null;
  reviewStatus: ChampionReviewStatus;
  ranking: { rank: number; totalPoints: number } | null;
  competitionResults: { placement: number | null }[];
  photos: { id: string }[];
};

type ChampionRow = {
  headline: string;
  enabled: boolean;
  updatedAt: Date;
  athleteProfile: ProfileRow;
};

/** A medal is a podium placement; every other placement counts for none. */
function medalsOf(results: readonly { placement: number | null }[]): ChampionMedals {
  const count = (placement: number): number =>
    results.filter((result) => result.placement === placement).length;

  return { gold: count(1), silver: count(2), bronze: count(3) };
}

function toProfile(row: ProfileRow): ChampionProfileRecord {
  return {
    athleteProfileId: row.id,
    legalFirstName: row.legalFirstName,
    legalLastName: row.legalLastName,
    nationality: row.nationality,
    belt: row.belt,
    weightClass: row.weightClass as WeightClass | null,
    reviewStatus: row.reviewStatus,
    rank: row.ranking?.rank ?? null,
    totalPoints: row.ranking?.totalPoints ?? null,
    medals: medalsOf(row.competitionResults),
    photoId: row.photos[0]?.id ?? null,
  };
}

function toRecord(row: ChampionRow): SeasonChampionRecord {
  return {
    headline: row.headline,
    enabled: row.enabled,
    updatedAt: row.updatedAt,
    profile: toProfile(row.athleteProfile),
  };
}

/** The Prisma-backed champion store: one row, its profile and the picker search. */
@Injectable()
export class PrismaSeasonChampionRepository implements SeasonChampionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async read(tx?: Prisma.TransactionClient): Promise<SeasonChampionRecord | null> {
    const client = tx ?? this.prisma;
    const row = await client.seasonChampion.findUnique({
      where: { slot: SEASON_CHAMPION_SLOT },
      select: CHAMPION_FIELDS,
    });

    return row === null ? null : toRecord(row);
  }

  async write(
    input: SeasonChampionWrite,
    tx?: Prisma.TransactionClient,
  ): Promise<SeasonChampionRecord> {
    const client = tx ?? this.prisma;
    const row = await client.seasonChampion.upsert({
      where: { slot: SEASON_CHAMPION_SLOT },
      create: {
        slot: SEASON_CHAMPION_SLOT,
        athleteProfileId: input.athleteProfileId,
        headline: input.headline,
        enabled: input.enabled,
        updatedById: input.updatedById,
      },
      update: {
        athleteProfileId: input.athleteProfileId,
        headline: input.headline,
        enabled: input.enabled,
        updatedById: input.updatedById,
      },
      select: CHAMPION_FIELDS,
    });

    return toRecord(row);
  }

  async clear(tx?: Prisma.TransactionClient): Promise<void> {
    const client = tx ?? this.prisma;

    await client.seasonChampion.deleteMany({ where: { slot: SEASON_CHAMPION_SLOT } });
  }

  async readProfile(
    athleteProfileId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<ChampionProfileRecord | null> {
    const client = tx ?? this.prisma;
    const row = await client.athleteProfile.findUnique({
      where: { id: athleteProfileId },
      select: PROFILE_FIELDS,
    });

    return row === null ? null : toProfile(row);
  }

  async searchApproved(
    query: string | null,
    limit: number,
    tx?: Prisma.TransactionClient,
  ): Promise<ChampionProfileRecord[]> {
    const client = tx ?? this.prisma;
    const tokens = query === null ? [] : query.split(' ').filter((token) => token !== '');
    const where: Prisma.AthleteProfileWhereInput = { reviewStatus: 'APPROVED' };

    // Every token has to match one of the two name columns, so "ali reza" finds
    // `Ali Rezaei` while a single stray letter does not match everyone.
    if (tokens.length > 0) {
      where.AND = tokens.map((token) => ({
        OR: [
          { legalFirstName: { contains: token, mode: 'insensitive' } },
          { legalLastName: { contains: token, mode: 'insensitive' } },
        ],
      }));
    }

    const rows = await client.athleteProfile.findMany({
      where,
      // Newest profile first: a fresh champion is usually the newest athlete.
      orderBy: { updatedAt: 'desc' },
      take: limit,
      select: PROFILE_FIELDS,
    });

    return rows.map(toProfile);
  }
}
