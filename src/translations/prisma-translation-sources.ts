import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { PrismaService } from '../database/prisma.service';
import { SEASON_CHAMPION_ENTITY_ID, type TranslationEntityType } from './translations.constants';
import type {
  TranslationSource,
  TranslationSourceItem,
  TranslationSourcePage,
} from './translation-sources';

/** The `contains` search every list shares: one word, case-insensitive. */
function contains(word: string): { contains: string; mode: 'insensitive' } {
  return { contains: word, mode: 'insensitive' };
}

/** Keeps only the texts that are actually filled; a null column has no base text. */
function filled(texts: Record<string, string | null>): Record<string, string> {
  const base: Record<string, string> = {};

  for (const [field, text] of Object.entries(texts)) {
    if (text !== null && text !== '') base[field] = text;
  }

  return base;
}

function personName(person: { readonly legalFirstName: string; readonly legalLastName: string }) {
  return `${person.legalFirstName} ${person.legalLastName}`.trim();
}

/**
 * The Prisma side of the translation sources (stage 33): one query per entity
 * type, each ordered by something a person can follow (the athlete's name, the
 * slide's position, the event day) with the id as the tiebreak the cursor walks.
 */
@Injectable()
export class PrismaTranslationSources implements TranslationSource {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    entityType: TranslationEntityType,
    query: { readonly q?: string; readonly limit: number; readonly cursor?: string },
  ): Promise<TranslationSourcePage> {
    const { q, limit, cursor } = query;

    switch (entityType) {
      case 'athlete_profile':
        return this.profiles(q, limit, cursor);
      case 'athlete_highlight':
        return this.highlights(q, limit, cursor);
      case 'competition_result':
        return this.results(q, limit, cursor);
      case 'hero_slide':
        return this.heroSlides(limit, cursor);
      case 'archive_video':
        return this.archiveVideos(q, limit, cursor);
      case 'company':
        return this.companies(q, limit, cursor);
      case 'season_champion':
        return this.champion();
    }
  }

  async find(
    entityType: TranslationEntityType,
    entityId: string,
  ): Promise<TranslationSourceItem | null> {
    switch (entityType) {
      case 'athlete_profile': {
        const row = await this.prisma.athleteProfile.findFirst({
          where: { id: entityId, reviewStatus: 'APPROVED' },
          select: { id: true, legalFirstName: true, legalLastName: true, bio: true, belt: true },
        });

        return row === null ? null : this.profileItem(row);
      }
      case 'athlete_highlight': {
        const row = await this.prisma.athleteHighlight.findUnique({
          where: { id: entityId },
          select: {
            id: true,
            text: true,
            athleteProfile: {
              select: { legalFirstName: true, legalLastName: true, reviewStatus: true },
            },
          },
        });

        return row === null || row.athleteProfile.reviewStatus !== 'APPROVED'
          ? null
          : this.highlightItem(row);
      }
      case 'competition_result': {
        const row = await this.prisma.competitionResult.findUnique({
          where: { id: entityId },
          select: {
            id: true,
            eventName: true,
            eventDate: true,
            athleteProfile: {
              select: { legalFirstName: true, legalLastName: true, reviewStatus: true },
            },
          },
        });

        return row === null || row.athleteProfile.reviewStatus !== 'APPROVED'
          ? null
          : this.resultItem(row);
      }
      case 'hero_slide': {
        const row = await this.prisma.heroSlide.findUnique({
          where: { id: entityId },
          select: { id: true, position: true, title: true, subtitle: true, ctaLabel: true },
        });

        return row === null ? null : this.heroItem(row);
      }
      case 'archive_video': {
        const row = await this.prisma.archiveVideo.findUnique({
          where: { id: entityId },
          select: { id: true, title: true, description: true, eventDate: true },
        });

        return row === null ? null : this.archiveItem(row);
      }
      case 'company': {
        const row = await this.prisma.company.findFirst({
          where: { slug: entityId, deletedAt: null },
          select: { slug: true, displayName: true, description: true },
        });

        return row === null ? null : this.companyItem(row);
      }
      case 'season_champion': {
        if (entityId !== SEASON_CHAMPION_ENTITY_ID) return null;

        const row = await this.prisma.seasonChampion.findUnique({
          where: { slot: 1 },
          select: {
            headline: true,
            athleteProfile: {
              select: { legalFirstName: true, legalLastName: true, reviewStatus: true },
            },
          },
        });

        return row === null || row.athleteProfile.reviewStatus !== 'APPROVED'
          ? null
          : this.championItem(row);
      }
    }
  }

  async findProfileForUser(userId: string): Promise<TranslationSourceItem | null> {
    const row = await this.prisma.athleteProfile.findUnique({
      where: { userId },
      select: { id: true, legalFirstName: true, legalLastName: true, bio: true, belt: true },
    });

    return row === null ? null : this.profileItem(row);
  }

  private async profiles(q: string | undefined, limit: number, cursor: string | undefined) {
    const rows = await this.prisma.athleteProfile.findMany({
      where: {
        reviewStatus: 'APPROVED',
        ...(q === undefined
          ? {}
          : { OR: [{ legalFirstName: contains(q) }, { legalLastName: contains(q) }] }),
      },
      select: { id: true, legalFirstName: true, legalLastName: true, bio: true, belt: true },
      orderBy: [{ legalLastName: 'asc' }, { legalFirstName: 'asc' }, { id: 'asc' }],
      take: limit + 1,
      ...(cursor === undefined ? {} : { cursor: { id: cursor }, skip: 1 }),
    });

    return this.page(rows, limit, (row) => this.profileItem(row));
  }

  private async highlights(q: string | undefined, limit: number, cursor: string | undefined) {
    const rows = await this.prisma.athleteHighlight.findMany({
      where: {
        athleteProfile: { reviewStatus: 'APPROVED' },
        ...(q === undefined ? {} : { text: contains(q) }),
      },
      select: {
        id: true,
        text: true,
        athleteProfile: { select: { legalFirstName: true, legalLastName: true } },
      },
      orderBy: [{ athleteProfileId: 'asc' }, { position: 'asc' }, { id: 'asc' }],
      take: limit + 1,
      ...(cursor === undefined ? {} : { cursor: { id: cursor }, skip: 1 }),
    });

    return this.page(rows, limit, (row) => this.highlightItem(row));
  }

  private async results(q: string | undefined, limit: number, cursor: string | undefined) {
    const rows = await this.prisma.competitionResult.findMany({
      where: {
        athleteProfile: { reviewStatus: 'APPROVED' },
        ...(q === undefined ? {} : { eventName: contains(q) }),
      },
      select: {
        id: true,
        eventName: true,
        eventDate: true,
        athleteProfile: { select: { legalFirstName: true, legalLastName: true } },
      },
      orderBy: [{ eventDate: 'desc' }, { id: 'asc' }],
      take: limit + 1,
      ...(cursor === undefined ? {} : { cursor: { id: cursor }, skip: 1 }),
    });

    return this.page(rows, limit, (row) => this.resultItem(row));
  }

  private async heroSlides(limit: number, cursor: string | undefined) {
    const rows = await this.prisma.heroSlide.findMany({
      select: { id: true, position: true, title: true, subtitle: true, ctaLabel: true },
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
      take: limit + 1,
      ...(cursor === undefined ? {} : { cursor: { id: cursor }, skip: 1 }),
    });

    return this.page(rows, limit, (row) => this.heroItem(row));
  }

  private async archiveVideos(q: string | undefined, limit: number, cursor: string | undefined) {
    const rows = await this.prisma.archiveVideo.findMany({
      where: q === undefined ? {} : { title: contains(q) },
      select: { id: true, title: true, description: true, eventDate: true },
      orderBy: [{ eventDate: 'desc' }, { id: 'asc' }],
      take: limit + 1,
      ...(cursor === undefined ? {} : { cursor: { id: cursor }, skip: 1 }),
    });

    return this.page(rows, limit, (row) => this.archiveItem(row));
  }

  private async companies(q: string | undefined, limit: number, cursor: string | undefined) {
    const rows = await this.prisma.company.findMany({
      where: { deletedAt: null, ...(q === undefined ? {} : { displayName: contains(q) }) },
      select: { slug: true, displayName: true, description: true },
      orderBy: [{ slug: 'asc' }],
      take: limit + 1,
      ...(cursor === undefined ? {} : { cursor: { slug: cursor }, skip: 1 }),
    });

    return this.page(rows, limit, (row) => this.companyItem(row));
  }

  private async champion(): Promise<TranslationSourcePage> {
    const row = await this.prisma.seasonChampion.findUnique({
      where: { slot: 1 },
      select: {
        headline: true,
        athleteProfile: {
          select: { legalFirstName: true, legalLastName: true, reviewStatus: true },
        },
      },
    });

    if (row === null || row.athleteProfile.reviewStatus !== 'APPROVED') {
      return { items: [], nextCursor: null };
    }

    return { items: [this.championItem(row)], nextCursor: null };
  }

  private page<T>(
    rows: readonly T[],
    limit: number,
    toItem: (row: T) => TranslationSourceItem,
  ): TranslationSourcePage {
    const page = rows.slice(0, limit);
    const last = page.at(-1);

    return {
      items: page.map(toItem),
      nextCursor: rows.length > limit && last !== undefined ? toItem(last).id : null,
    };
  }

  private profileItem(row: {
    id: string;
    legalFirstName: string;
    legalLastName: string;
    bio: string | null;
    belt: string | null;
  }): TranslationSourceItem {
    return {
      id: row.id,
      label: personName(row),
      context: null,
      base: filled({ bio: row.bio, belt: row.belt }),
    };
  }

  private highlightItem(row: {
    id: string;
    text: string;
    athleteProfile: { legalFirstName: string; legalLastName: string };
  }): TranslationSourceItem {
    return {
      id: row.id,
      label: row.text,
      context: personName(row.athleteProfile),
      base: { text: row.text },
    };
  }

  private resultItem(row: {
    id: string;
    eventName: string;
    eventDate: Date;
    athleteProfile: { legalFirstName: string; legalLastName: string };
  }): TranslationSourceItem {
    return {
      id: row.id,
      label: row.eventName,
      context: `${personName(row.athleteProfile)} · ${row.eventDate.toISOString().slice(0, 10)}`,
      base: { eventName: row.eventName },
    };
  }

  private heroItem(row: {
    id: string;
    position: number;
    title: string;
    subtitle: string | null;
    ctaLabel: string | null;
  }): TranslationSourceItem {
    return {
      id: row.id,
      label: row.title,
      context: `#${row.position}`,
      base: filled({ title: row.title, subtitle: row.subtitle, ctaLabel: row.ctaLabel }),
    };
  }

  private archiveItem(row: {
    id: string;
    title: string;
    description: string | null;
    eventDate: Date;
  }): TranslationSourceItem {
    return {
      id: row.id,
      label: row.title,
      context: row.eventDate.toISOString().slice(0, 10),
      base: filled({ title: row.title, description: row.description }),
    };
  }

  private companyItem(row: {
    slug: string;
    displayName: string;
    description: string | null;
  }): TranslationSourceItem {
    return {
      id: row.slug,
      label: row.displayName,
      context: null,
      base: filled({ displayName: row.displayName, description: row.description }),
    };
  }

  private championItem(row: {
    headline: string;
    athleteProfile: { legalFirstName: string; legalLastName: string };
  }): TranslationSourceItem {
    return {
      id: SEASON_CHAMPION_ENTITY_ID,
      label: row.headline,
      context: personName(row.athleteProfile),
      base: { headline: row.headline },
    };
  }
}
