import 'reflect-metadata';

/**
 * Real athlete import (stage 31).
 *
 * Writes the real athletes the owner sent into the database: the account, the
 * approved profile, the results and the career highlights, the recomputed
 * standings, and every picture - the portrait as the profile's main photo and
 * the other pictures as its posts.
 *
 * The script is safe to re-run:
 *
 * - it requires `--confirm`; anything else prints the usage and exits 2;
 * - every athlete is found by their account name, so a second run corrects the
 *   same rows instead of adding twins;
 * - every text is checked against the same rules as the panel before a row is
 *   written: a malformed fixture fails the run before anything is written;
 * - a picture already stored is never uploaded twice: the digest of the
 *   sanitized bytes identifies it, and a picture a reviewer removed or rejected
 *   stays that way (the import never overturns a staff decision);
 * - the pictures travel through the same pipeline as a user upload - size,
 *   format from the magic bytes, metadata stripping - and are encrypted and
 *   stored in the private bucket; only the fixture's own scan verdict differs,
 *   because the bytes are code-reviewed constants, not an anonymous upload.
 *
 * Run it inside the backend container (see docs/DEPLOY.md):
 *
 * ```sh
 * docker compose --env-file deploy/.env.production -f deploy/docker-compose.prod.yml \
 *   exec backend node dist/scripts/import-athlete.js --confirm
 * ```
 */
import { PrismaClient, type Prisma } from '@prisma/client';

import { MAX_PROFILE_PHOTO_BYTES } from '../athlete/photos/profile-photo.dto';
import { loadEnv, type Env } from '../config/env';
import { DocumentCryptoService } from '../documents/document-crypto.service';
import { buildDocumentStorage, buildKeyWrapper } from '../documents/documents.module';
import { createObjectKey, type DocumentStorage } from '../documents/document-storage';
import {
  DocumentIngestService,
  type IngestedDocument,
} from '../documents/ingest/document-ingest.service';
import type { VirusScanner } from '../documents/ingest/virus-scanner';
import { assignCompetitionRanks } from '../ranking/ranking.service';
import {
  KFA_ATHLETES,
  KFA_ATHLETE_PHOTOS,
  type AthletePhotoSeed,
  type AthleteSeed,
} from './athlete-data.fixtures';
import { ATHLETE_PHOTOS } from './athlete-photos.fixtures';

/** The staff account every imported row is attributed to. It cannot sign in. */
export const IMPORT_USERNAME = 'kfa_athletes_import';
export const IMPORT_EMAIL = 'kfa-athletes-import@kfa.example';

export const USAGE = 'usage: node dist/scripts/import-athlete.js --confirm';

/** Control characters and the tag brackets; every line of the fixture is plain text. */
const NOT_PLAIN_LINE = /[\u0000-\u001f\u007f<>]/;

const MAX_NAME_LENGTH = 100;
const MAX_EVENT_NAME_LENGTH = 120;
const MAX_HIGHLIGHT_LENGTH = 200;
const MAX_BIO_LENGTH = 160;
const MAX_BELT_LENGTH = 30;
const MAX_COACH_LENGTH = 120;
const MAX_CITY_LENGTH = 100;
const MAX_CAPTION_LENGTH = 160;
const MAX_POINTS = 1_000;
/** The vocabulary the public pages read; a value outside it is never printed. */
const WEIGHT_CLASSES: readonly string[] = [
  'lightweight',
  'welterweight',
  'middleweight',
  'heavyweight',
];

/** One line of plain text the panel would also accept. */
function validLine(value: string, max: number): boolean {
  return (
    value.trim() !== '' &&
    value === value.trim() &&
    value.length <= max &&
    !NOT_PLAIN_LINE.test(value)
  );
}

/** `YYYY-MM-DD` that names a real calendar day. */
function validDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;

  const parsed = new Date(`${value}T00:00:00.000Z`);

  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** Every problem of one athlete, so a bad fixture fails before any write. */
export function athleteProblems(
  athlete: AthleteSeed,
  photos: readonly AthletePhotoSeed[],
): string[] {
  const problems: string[] = [];

  if (!validLine(athlete.username, 64) || !/^[a-z0-9_]+$/.test(athlete.username)) {
    problems.push('username');
  }
  if (!validLine(athlete.firstName, MAX_NAME_LENGTH)) problems.push('first name');
  if (!validLine(athlete.lastName, MAX_NAME_LENGTH)) problems.push('last name');
  if (!validDay(athlete.dateOfBirth)) problems.push('date of birth');
  if (!/^[A-Z]{2}$/.test(athlete.nationality)) problems.push('nationality');
  if (!/^[A-Z]{2}$/.test(athlete.countryOfResidence)) problems.push('country of residence');
  if (!validLine(athlete.city, MAX_CITY_LENGTH)) problems.push('city');
  if (!Number.isInteger(athlete.weightKg) || athlete.weightKg < 20 || athlete.weightKg > 300) {
    problems.push('weight');
  }
  if (!WEIGHT_CLASSES.includes(athlete.weightClass)) problems.push('weight class');
  if (!validLine(athlete.belt, MAX_BELT_LENGTH)) problems.push('belt');
  if (!validLine(athlete.bio, MAX_BIO_LENGTH)) problems.push('bio');
  if (!validLine(athlete.coachName, MAX_COACH_LENGTH)) problems.push('coach');
  if (!Number.isInteger(athlete.wins) || athlete.wins < 0) problems.push('wins');
  if (!Number.isInteger(athlete.losses) || athlete.losses < 0) problems.push('losses');
  if (athlete.instagramHandle !== null && !/^[A-Za-z0-9._]{1,30}$/.test(athlete.instagramHandle)) {
    problems.push('instagram handle');
  }

  const events = new Set<string>();

  for (const result of athlete.results) {
    if (!validLine(result.eventName, MAX_EVENT_NAME_LENGTH)) problems.push('result event');
    if (!validDay(result.eventDate)) problems.push('result date');
    if (
      result.placement !== null &&
      (!Number.isInteger(result.placement) || result.placement < 1 || result.placement > 999)
    ) {
      problems.push('result placement');
    }
    if (!Number.isInteger(result.points) || result.points < 0 || result.points > MAX_POINTS) {
      problems.push('result points');
    }
    if (!WEIGHT_CLASSES.includes(result.weightClass)) problems.push('result weight class');

    const key = `${result.eventName}\u0000${result.eventDate}`;
    if (events.has(key)) problems.push('duplicate result');
    events.add(key);
  }

  athlete.highlights.forEach((highlight, index) => {
    if (!validLine(highlight.text, MAX_HIGHLIGHT_LENGTH)) problems.push(`highlight ${index}`);
  });

  const own = photos.filter((photo) => photo.username === athlete.username);
  const mains = own.filter((photo) => photo.role === 'main');

  if (mains.length > 1) problems.push('more than one main photo');

  const orders = new Set<number>();

  for (const photo of own) {
    if (ATHLETE_PHOTOS[photo.photoKey] === undefined) problems.push(`photo ${photo.photoKey}`);
    if (photo.caption !== null && !validLine(photo.caption, MAX_CAPTION_LENGTH)) {
      problems.push(`photo caption ${photo.photoKey}`);
    }

    if (photo.role === 'post') {
      if (!Number.isInteger(photo.order) || photo.order < 0) problems.push('post order');
      if (orders.has(photo.order)) problems.push('duplicate post order');
      orders.add(photo.order);
    }
  }

  return problems;
}

/** `YYYY-MM-DD` as the UTC midnight of that calendar day. */
function day(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

/**
 * The scan verdict for fixture bytes.
 *
 * The pictures are constants in this repository, reviewed with the code, and
 * the pipeline has already stripped every metadata segment before the scan
 * runs. The scanner still has to exist: without one the pipeline refuses every
 * upload, by design.
 */
const FIXTURE_SCANNER: VirusScanner = {
  scan: (): Promise<void> => Promise.resolve(),
};

/** The seams the photo import needs; tests hand in in-memory implementations. */
export interface AthletePhotoServices {
  readonly ingest: DocumentIngestService;
  readonly crypto: DocumentCryptoService;
  readonly storage: DocumentStorage;
}

type Db = PrismaClient | Prisma.TransactionClient;

export interface ImportSummary {
  readonly athletes: number;
  readonly results: number;
  readonly highlights: number;
  readonly photos: number;
  readonly photosKept: number;
  readonly ranked: number;
}

async function importAccount(db: Db): Promise<{ id: string }> {
  return db.user.upsert({
    where: { username: IMPORT_USERNAME },
    create: {
      username: IMPORT_USERNAME,
      email: IMPORT_EMAIL,
      role: 'ADMIN',
      status: 'ACTIVE',
      emailVerifiedAt: new Date(),
    },
    update: {},
    select: { id: true },
  });
}

interface ImportedProfile {
  readonly profileId: string;
  readonly results: number;
  readonly highlights: number;
}

async function importAthlete(
  db: Db,
  athlete: AthleteSeed,
  actorId: string,
  now: Date,
): Promise<ImportedProfile> {
  // No password hash: the account exists for the profile to hang from and can
  // never be signed in with. The athlete can claim it later through support.
  const user = await db.user.upsert({
    where: { username: athlete.username },
    create: {
      username: athlete.username,
      email: athlete.email,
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
    dateOfBirth: day(athlete.dateOfBirth),
    gender: athlete.gender,
    nationality: athlete.nationality,
    countryOfResidence: athlete.countryOfResidence,
    city: athlete.city,
    coachName: athlete.coachName,
    weightKg: athlete.weightKg,
    weightClass: athlete.weightClass,
    belt: athlete.belt,
    bio: athlete.bio,
    instagramHandle: athlete.instagramHandle,
    wins: athlete.wins,
    losses: athlete.losses,
    // A real profile the owner sent is published at once; the reviewer columns
    // name the import account so the panel shows who approved it.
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

  // The fixture is the whole record of this athlete: a corrected date or a
  // removed result replaces the list instead of piling rows up on every run.
  await db.competitionResult.deleteMany({ where: { athleteProfileId: profile.id } });

  for (const result of athlete.results) {
    await db.competitionResult.create({
      data: {
        athleteProfileId: profile.id,
        eventName: result.eventName,
        eventDate: day(result.eventDate),
        points: result.points,
        placement: result.placement,
        weightClass: result.weightClass,
        enteredById: actorId,
      },
    });
  }

  await db.athleteHighlight.deleteMany({ where: { athleteProfileId: profile.id } });

  for (const [position, highlight] of athlete.highlights.entries()) {
    await db.athleteHighlight.create({
      data: { athleteProfileId: profile.id, position, text: highlight.text },
    });
  }

  return {
    profileId: profile.id,
    results: athlete.results.length,
    highlights: athlete.highlights.length,
  };
}

/**
 * Recomputes every standings row from the stored results, with the same rule
 * the API's recompute uses: a row whose total and rank did not change is left
 * alone, a moved row remembers the rank it held before, and the row of an
 * athlete without results is removed.
 */
async function recomputeRankings(db: Db): Promise<number> {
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

    if (
      before !== undefined &&
      before.totalPoints === row.totalPoints &&
      before.rank === row.rank
    ) {
      continue;
    }

    const previousRank =
      before === undefined ? null : before.rank === row.rank ? before.previousRank : before.rank;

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

  const rankedIds = new Set(ranked.map((row) => row.athleteProfileId));

  for (const row of current) {
    if (rankedIds.has(row.athleteProfileId)) continue;

    await db.athleteRanking.delete({ where: { athleteProfileId: row.athleteProfileId } });
  }

  return ranked.length;
}

interface PhotoImport {
  readonly added: number;
  readonly kept: number;
}

/**
 * Imports the pictures of one profile.
 *
 * The digest of the sanitized bytes is the key: a picture that is already
 * stored is kept as it is (its status is a staff decision), and a missing one
 * travels through ingest, is sealed under a fresh object key and is stored as
 * APPROVED with the import account as its reviewer. The main photo is the
 * profile's portrait; the posts are the other pictures, newest first.
 */
async function importPhotos(
  prisma: PrismaClient,
  profileId: string,
  photos: readonly AthletePhotoSeed[],
  actorId: string,
  services: AthletePhotoServices,
  now: Date,
): Promise<PhotoImport> {
  let added = 0;
  let kept = 0;

  for (const photo of photos) {
    const base64 = ATHLETE_PHOTOS[photo.photoKey];

    if (base64 === undefined) throw new Error(`missing photo fixture: ${photo.photoKey}`);

    const ingested = await services.ingest.process(
      { bytes: Buffer.from(base64, 'base64'), claimedMime: 'image/jpeg' },
      { maxBytes: MAX_PROFILE_PHOTO_BYTES },
    );
    const existing = await prisma.profilePhoto.findFirst({
      where: { athleteProfileId: profileId, sha256: ingested.sha256 },
      select: { id: true, status: true, isMain: true },
    });

    if (existing !== null) {
      // A takedown or a rejection stays: the import never overturns a reviewer.
      if (existing.status === 'APPROVED' && photo.role === 'main' && !existing.isMain) {
        await promoteMain(prisma, profileId, existing.id);
      }

      kept += 1;
      continue;
    }

    await storePhoto(prisma, profileId, photo, ingested, actorId, services, now);
    added += 1;
  }

  return { added, kept };
}

async function promoteMain(
  prisma: PrismaClient,
  profileId: string,
  photoId: string,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.profilePhoto.updateMany({
      where: { athleteProfileId: profileId, isMain: true },
      data: { isMain: false },
    });
    await tx.profilePhoto.update({ where: { id: photoId }, data: { isMain: true } });
  });
}

/** Seals one sanitized picture, stores the ciphertext and writes the row. */
async function storePhoto(
  prisma: PrismaClient,
  profileId: string,
  photo: AthletePhotoSeed,
  ingested: IngestedDocument,
  actorId: string,
  services: AthletePhotoServices,
  now: Date,
): Promise<void> {
  const objectKey = createObjectKey();
  const sealed = await services.crypto.encrypt(ingested.bytes, objectKey);

  await services.storage.put(objectKey, sealed.ciphertext);

  try {
    await prisma.$transaction(async (tx) => {
      if (photo.role === 'main') {
        // One main photo per profile: the old portrait steps down first, so the
        // partial unique index never sees two.
        await tx.profilePhoto.updateMany({
          where: { athleteProfileId: profileId, isMain: true },
          data: { isMain: false },
        });
      }

      await tx.profilePhoto.create({
        data: {
          athleteProfileId: profileId,
          objectKey,
          caption: photo.caption,
          status: 'APPROVED',
          isMain: photo.role === 'main',
          contentType: ingested.type === 'png' ? 'image/png' : 'image/jpeg',
          sizeBytes: ingested.bytes.length,
          sha256: ingested.sha256,
          keyId: sealed.keyId,
          wrappedDek: new Uint8Array(sealed.wrappedDek),
          iv: new Uint8Array(sealed.iv),
          authTag: new Uint8Array(sealed.authTag),
          reviewedAt: now,
          reviewedById: actorId,
          // The posts list reads newest first; the fixture order decides which
          // post is the first one instead of the order the rows were written.
          createdAt: new Date(now.getTime() - photo.order * 1_000),
        },
      });
    });
  } catch (error) {
    // The row is the source of truth: a refused insert must not leave a blob
    // nobody can find again.
    await services.storage.delete(objectKey).catch(() => undefined);
    throw error;
  }
}

/**
 * Writes every athlete, recomputes the standings and imports the pictures.
 * The data rows share one transaction; each picture is stored afterwards in its
 * own short transaction, so a storage outage cannot half-write a profile.
 */
export async function importAthletes(
  prisma: PrismaClient,
  services: AthletePhotoServices,
  now: Date = new Date(),
): Promise<ImportSummary> {
  const problems = KFA_ATHLETES.flatMap((athlete) =>
    athleteProblems(athlete, KFA_ATHLETE_PHOTOS).map(
      (problem) => `${athlete.username}: ${problem}`,
    ),
  );

  // Fail closed: a broken fixture never writes a half-imported athlete.
  if (problems.length > 0) throw new Error(`invalid athlete fixture: ${problems.join(', ')}`);

  const data = await prisma.$transaction(
    async (tx) => {
      const actor = await importAccount(tx);
      const profiles: { athlete: AthleteSeed; profileId: string }[] = [];
      let results = 0;
      let highlights = 0;

      for (const athlete of KFA_ATHLETES) {
        const imported = await importAthlete(tx, athlete, actor.id, now);
        profiles.push({ athlete, profileId: imported.profileId });
        results += imported.results;
        highlights += imported.highlights;
      }

      const ranked = await recomputeRankings(tx);

      return { actorId: actor.id, profiles, results, highlights, ranked };
    },
    { maxWait: 10_000, timeout: 60_000 },
  );

  let photos = 0;
  let photosKept = 0;

  for (const { athlete, profileId } of data.profiles) {
    const own = KFA_ATHLETE_PHOTOS.filter((photo) => photo.username === athlete.username);
    const result = await importPhotos(prisma, profileId, own, data.actorId, services, now);
    photos += result.added;
    photosKept += result.kept;
  }

  return {
    athletes: data.profiles.length,
    results: data.results,
    highlights: data.highlights,
    photos,
    photosKept,
    ranked: data.ranked,
  };
}

/** The two environment blocks the photo pipeline is built from. */
export interface AthletePhotoEnv {
  readonly DOCUMENT_MASTER_KEY?: Env['DOCUMENT_MASTER_KEY'];
  readonly DOCUMENT_MASTER_KEY_ID?: Env['DOCUMENT_MASTER_KEY_ID'];
  readonly DOCUMENT_MASTER_KEY_PREVIOUS?: Env['DOCUMENT_MASTER_KEY_PREVIOUS'];
  readonly DOCUMENT_MASTER_KEY_PREVIOUS_ID?: Env['DOCUMENT_MASTER_KEY_PREVIOUS_ID'];
  readonly S3_ENDPOINT?: Env['S3_ENDPOINT'];
  readonly S3_REGION?: Env['S3_REGION'];
  readonly S3_BUCKET?: Env['S3_BUCKET'];
  readonly S3_ACCESS_KEY_ID?: Env['S3_ACCESS_KEY_ID'];
  readonly S3_SECRET_ACCESS_KEY?: Env['S3_SECRET_ACCESS_KEY'];
  readonly S3_FORCE_PATH_STYLE?: Env['S3_FORCE_PATH_STYLE'];
}

/** The photo pipeline from the environment, or a plain sentence on what is missing. */
export function photoServicesFromEnv(env: AthletePhotoEnv): AthletePhotoServices {
  if (env.DOCUMENT_MASTER_KEY === undefined) {
    throw new Error(
      'DOCUMENT_MASTER_KEY is not set: the profile photos cannot be encrypted, so nothing was written',
    );
  }

  if (env.S3_ENDPOINT === undefined || env.S3_BUCKET === undefined) {
    throw new Error(
      'S3_ENDPOINT / S3_BUCKET are not set: the profile photos have no private store, so nothing was written',
    );
  }

  return {
    ingest: new DocumentIngestService(FIXTURE_SCANNER),
    crypto: new DocumentCryptoService(
      buildKeyWrapper({
        DOCUMENT_MASTER_KEY: env.DOCUMENT_MASTER_KEY,
        DOCUMENT_MASTER_KEY_ID: env.DOCUMENT_MASTER_KEY_ID,
        DOCUMENT_MASTER_KEY_PREVIOUS: env.DOCUMENT_MASTER_KEY_PREVIOUS,
        DOCUMENT_MASTER_KEY_PREVIOUS_ID: env.DOCUMENT_MASTER_KEY_PREVIOUS_ID,
      }),
    ),
    storage: buildDocumentStorage({
      S3_ENDPOINT: env.S3_ENDPOINT,
      S3_REGION: env.S3_REGION,
      S3_BUCKET: env.S3_BUCKET,
      S3_ACCESS_KEY_ID: env.S3_ACCESS_KEY_ID,
      S3_SECRET_ACCESS_KEY: env.S3_SECRET_ACCESS_KEY,
      S3_FORCE_PATH_STYLE: env.S3_FORCE_PATH_STYLE,
    }),
  };
}

async function main(): Promise<void> {
  if (!process.argv.slice(2).includes('--confirm')) {
    process.stdout.write(`${USAGE}\n`);
    process.exitCode = 2;
    return;
  }

  const services = photoServicesFromEnv(loadEnv());
  const prisma = new PrismaClient();

  try {
    const summary = await importAthletes(prisma, services);
    process.stdout.write(`athletes imported: ${JSON.stringify(summary)}\n`);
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
