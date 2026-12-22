import 'reflect-metadata';

/**
 * Demo content seed (stage 24).
 *
 * Plants the demo content the public pages show into PostgreSQL: the invented
 * athletes with one result each (so the standings are derived, never typed),
 * the six calendar events, the stats row, the six placeholder partners and the
 * season champion. Nothing here is a real person, event or sponsor.
 *
 * The seed is safe to re-run:
 *
 * - it requires `--confirm`; anything else prints the usage and exits 2;
 * - every row it owns is found by a stable key (username, slug, event id, the
 *   singleton slot), so a second run updates instead of duplicating;
 * - the accounts it creates have no password hash, so nobody can sign in as a
 *   seeded athlete;
 * - the standings are recomputed with the same rule the API uses, and a demo
 *   athlete's previous rank comes from the fixture so the movement arrow shows.
 *
 * Run it inside the backend container (see docs/DEPLOY.md):
 *
 * ```sh
 * docker compose --env-file deploy/.env.production -f deploy/docker-compose.prod.yml \
 *   exec backend node dist/scripts/seed-demo-content.js --confirm
 * ```
 */
import { PrismaClient, type Prisma } from '@prisma/client';

import { assignCompetitionRanks } from '../ranking/ranking.service';
import {
  DEMO_ATHLETES,
  DEMO_BIRTH_DATES,
  DEMO_CHAMPION_HEADLINE,
  DEMO_CITIES,
  DEMO_COMPANIES,
  DEMO_EVENTS,
  DEMO_RESULT_EVENT_DATE,
  DEMO_RESULT_EVENT_NAME,
  DEMO_STATS,
  type DemoAthlete,
  type DemoCompany,
  type DemoEvent,
} from './demo-content.fixtures';

/** The staff account every seeded row is attributed to. It cannot sign in. */
export const SEED_USERNAME = 'kfa_demo_seed';
export const SEED_EMAIL = 'kfa-demo-seed@kfa.example';

export const USAGE = 'usage: node dist/scripts/seed-demo-content.js --confirm';

/** The lowercase slug of a name, for the account key and the e-mail address. */
export function slugOf(athlete: DemoAthlete): string {
  return `${athlete.firstName} ${athlete.lastName}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function demoUsername(athlete: DemoAthlete): string {
  return `demo_${slugOf(athlete).replace(/-/g, '_')}`;
}

export function demoEmail(athlete: DemoAthlete): string {
  return `demo-${slugOf(athlete)}@kfa.example`;
}

/** One result may carry at most 1000 points; a larger total is split over rows. */
export const MAX_RESULT_POINTS = 1_000;

export function resultPointChunks(points: number): number[] {
  const chunks: number[] = [];

  for (let left = points; left > 0; left -= MAX_RESULT_POINTS) {
    chunks.push(Math.min(left, MAX_RESULT_POINTS));
  }

  return chunks;
}

/** `YYYY-MM-DD` as the UTC midnight of that calendar day. */
function day(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

export interface SeedSummary {
  readonly athletes: number;
  readonly events: number;
  readonly companies: number;
  readonly ranked: number;
}

type Db = PrismaClient | Prisma.TransactionClient;

async function seedAccount(db: Db): Promise<{ id: string }> {
  // No password hash: the account exists for attribution only and can never be
  // signed in with.
  return db.user.upsert({
    where: { username: SEED_USERNAME },
    create: {
      username: SEED_USERNAME,
      email: SEED_EMAIL,
      role: 'ADMIN',
      status: 'ACTIVE',
      emailVerifiedAt: new Date(),
    },
    update: {},
    select: { id: true },
  });
}

async function seedAthlete(
  db: Db,
  athlete: DemoAthlete,
  actorId: string,
  now: Date,
): Promise<{ profileId: string }> {
  const username = demoUsername(athlete);
  const user = await db.user.upsert({
    where: { username },
    create: {
      username,
      email: demoEmail(athlete),
      role: 'ATHLETE',
      status: 'ACTIVE',
      emailVerifiedAt: now,
    },
    update: {},
    select: { id: true },
  });

  const profileFields = {
    legalFirstName: athlete.firstName,
    legalLastName: athlete.lastName,
    dateOfBirth: day(DEMO_BIRTH_DATES[athlete.ageGroup]),
    gender: athlete.gender === 'male' ? ('MALE' as const) : ('FEMALE' as const),
    nationality: athlete.country,
    countryOfResidence: athlete.country,
    city: DEMO_CITIES[athlete.country] ?? 'Istanbul',
    weightClass: athlete.weightClass,
    // A plausible record for the resume card; the standings come from the result.
    wins: Math.max(0, 22 - athlete.rank),
    losses: 1 + (athlete.rank % 4),
    reviewStatus: 'APPROVED' as const,
    submittedAt: now,
    reviewedAt: now,
    reviewedById: actorId,
  };

  const profile = await db.athleteProfile.upsert({
    where: { userId: user.id },
    create: { userId: user.id, ...profileFields },
    update: profileFields,
    select: { id: true },
  });

  // The athlete's total is spread over as few results as the 0..1000 range of
  // one row allows; the top three carry their podium place on the first one so
  // the resume shows real medals.
  await db.competitionResult.deleteMany({ where: { athleteProfileId: profile.id } });
  const chunks = resultPointChunks(athlete.points);

  for (const [index, points] of chunks.entries()) {
    await db.competitionResult.create({
      data: {
        athleteProfileId: profile.id,
        eventName: DEMO_RESULT_EVENT_NAME,
        eventDate: day(DEMO_RESULT_EVENT_DATE),
        points,
        placement: index === 0 && athlete.rank <= 3 ? athlete.rank : null,
        weightClass: athlete.weightClass,
        enteredById: actorId,
      },
    });
  }

  return { profileId: profile.id };
}

async function seedEvents(db: Db): Promise<number> {
  for (const event of DEMO_EVENTS) {
    const fields = (item: DemoEvent) => ({
      name: item.name,
      city: item.city,
      country: item.country,
      startsAt: day(item.startsAt),
      endsAt: day(item.endsAt),
      status: item.status,
    });

    await db.siteEvent.upsert({
      where: { id: event.id },
      create: { id: event.id, ...fields(event) },
      update: fields(event),
    });
  }

  return DEMO_EVENTS.length;
}

async function seedCompanies(db: Db, actorId: string): Promise<number> {
  for (const company of DEMO_COMPANIES) {
    const fields = (item: DemoCompany) => ({
      displayName: item.displayName,
      country: 'TR',
      kind: item.kind,
      description: item.description,
      websiteUrl: item.websiteUrl,
      legalName: item.displayName,
      updatedById: actorId,
    });

    await db.company.upsert({
      where: { slug: company.slug },
      create: { slug: company.slug, createdById: actorId, ...fields(company) },
      update: fields(company),
    });
  }

  return DEMO_COMPANIES.length;
}

/**
 * Recomputes every standings row from the stored results, with the same rule the
 * API's recompute uses. A demo athlete's previous rank is the fixture's value
 * (so the arrow shows on the seeded page); every other row follows the live
 * rule: the rank it held before the change, kept while it does not move.
 */
async function seedRankings(
  db: Db,
  demoPrevious: ReadonlyMap<string, number | null>,
): Promise<number> {
  const totals = await db.competitionResult.groupBy({
    by: ['athleteProfileId'],
    where: { athleteProfile: { reviewStatus: 'APPROVED' } },
    _sum: { points: true },
  });
  const ranked = assignCompetitionRanks(
    totals.map((group) => ({
      athleteProfileId: group.athleteProfileId,
      totalPoints: group._sum.points ?? 0,
    })),
  );
  const current = await db.athleteRanking.findMany();
  const existing = new Map(current.map((row) => [row.athleteProfileId, row]));

  for (const row of ranked) {
    const before = existing.get(row.athleteProfileId);
    const previousRank = demoPrevious.has(row.athleteProfileId)
      ? (demoPrevious.get(row.athleteProfileId) ?? null)
      : before === undefined
        ? null
        : before.rank === row.rank
          ? before.previousRank
          : before.rank;

    await db.athleteRanking.upsert({
      where: { athleteProfileId: row.athleteProfileId },
      create: {
        athleteProfileId: row.athleteProfileId,
        totalPoints: row.totalPoints,
        rank: row.rank,
        previousRank,
      },
      update: { totalPoints: row.totalPoints, rank: row.rank, previousRank },
    });
  }

  return ranked.length;
}

/** Plants every demo row in one transaction and reports what it wrote. */
export async function seedDemoContent(prisma: PrismaClient): Promise<SeedSummary> {
  const now = new Date();

  return prisma.$transaction(
    async (tx) => {
      const actor = await seedAccount(tx);
      const profiles: { athlete: DemoAthlete; profileId: string }[] = [];

      for (const athlete of DEMO_ATHLETES) {
        const { profileId } = await seedAthlete(tx, athlete, actor.id, now);
        profiles.push({ athlete, profileId });
      }

      const events = await seedEvents(tx);
      const companies = await seedCompanies(tx, actor.id);

      // The stats row is the singleton the migration created; the seed fills it.
      await tx.siteStats.update({
        where: { slot: 1 },
        data: {
          countries: DEMO_STATS.countries,
          athletes: DEMO_STATS.athletes,
          weightClasses: DEMO_STATS.weightClasses,
          prizePool: DEMO_STATS.prizePool,
        },
      });

      const ranked = await seedRankings(
        tx,
        new Map(profiles.map(({ athlete, profileId }) => [profileId, athlete.previousRank])),
      );

      const champion = profiles.find(({ athlete }) => athlete.rank === 1);

      if (champion !== undefined) {
        await tx.seasonChampion.upsert({
          where: { slot: 1 },
          create: {
            slot: 1,
            athleteProfileId: champion.profileId,
            headline: DEMO_CHAMPION_HEADLINE,
            enabled: true,
            updatedById: actor.id,
          },
          update: {
            athleteProfileId: champion.profileId,
            headline: DEMO_CHAMPION_HEADLINE,
            enabled: true,
            updatedById: actor.id,
          },
        });
      }

      return {
        athletes: profiles.length,
        events,
        companies,
        ranked,
      };
    },
    { maxWait: 10_000, timeout: 60_000 },
  );
}

async function main(): Promise<void> {
  if (!process.argv.slice(2).includes('--confirm')) {
    process.stdout.write(`${USAGE}\n`);
    process.exitCode = 2;
    return;
  }

  const prisma = new PrismaClient();

  try {
    const summary = await seedDemoContent(prisma);
    process.stdout.write(`demo content seeded: ${JSON.stringify(summary)}\n`);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  void main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
