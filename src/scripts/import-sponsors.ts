import 'reflect-metadata';

/**
 * Sponsor import (stage 25).
 *
 * Writes the five real sponsor companies into the database with their contact
 * channels and logos, and retires the six placeholder partners the demo seed
 * used to plant (`deleted_at` is stamped; the rows stay for the trail).
 *
 * The script is safe to re-run:
 *
 * - it requires `--confirm`; anything else prints the usage and exits 2;
 * - every company is found by its immutable slug, its channels are replaced as
 *   one list and its logo is upserted, so a second run changes nothing twice;
 * - every channel value is checked against its kind's pattern before a row is
 *   written: a value that would not become a working link fails the run;
 * - it never deletes a row, so the demo partners keep their history.
 *
 * Run it inside the backend container (see docs/DEPLOY.md):
 *
 * ```sh
 * docker compose --env-file deploy/.env.production -f deploy/docker-compose.prod.yml \
 *   exec backend node dist/scripts/import-sponsors.js --confirm
 * ```
 */
import { createHash } from 'node:crypto';
import { PrismaClient, type Prisma } from '@prisma/client';

import {
  isValidContactValue,
  MAX_CONTACT_LABEL_LENGTH,
  MAX_CONTACT_VALUE_LENGTH,
} from '../company/company-contacts';
import {
  DEMO_PARTNER_SLUGS,
  SPONSORS,
  type SponsorContactSeed,
  type SponsorSeed,
} from './sponsor-data.fixtures';
import { SPONSOR_LOGOS } from './sponsor-logos.fixtures';

/** The staff account every imported row is attributed to. It cannot sign in. */
export const IMPORT_USERNAME = 'kfa_sponsors_import';
export const IMPORT_EMAIL = 'kfa-sponsors-import@kfa.example';

export const USAGE = 'usage: node dist/scripts/import-sponsors.js --confirm';

/** Plain text: no control characters and no angle brackets, like the staff DTO. */
const NOT_PLAIN_TEXT = /[\u0000-\u001f\u007f<>]/;

/** A contact row this script is willing to write, or the reason it is not. */
export function contactProblem(contact: SponsorContactSeed): string | null {
  const value = contact.value.trim();

  if (value === '' || value.length > MAX_CONTACT_VALUE_LENGTH) return 'value length';
  if (NOT_PLAIN_TEXT.test(value)) return 'value characters';
  if (!isValidContactValue(contact.kind, value)) return `value pattern for ${contact.kind}`;
  if (
    contact.label !== null &&
    (contact.label.trim() === '' || contact.label.length > MAX_CONTACT_LABEL_LENGTH)
  ) {
    return 'label length';
  }
  if (contact.label !== null && NOT_PLAIN_TEXT.test(contact.label)) return 'label characters';

  return null;
}

/** Every problem of one sponsor, so a bad fixture fails before any write. */
export function sponsorProblems(sponsor: SponsorSeed): string[] {
  const problems: string[] = [];

  if (!/^[a-z0-9-]{3,60}$/.test(sponsor.slug)) problems.push('slug pattern');
  if (sponsor.displayName.trim() === '' || sponsor.displayName.length > 120)
    problems.push('display name');
  if (!/^[A-Z]{2}$/.test(sponsor.country)) problems.push('country');
  if (NOT_PLAIN_TEXT.test(sponsor.description) || sponsor.description.length > 2_000) {
    problems.push('description');
  }
  if (sponsor.websiteUrl !== null && !/^https:\/\//.test(sponsor.websiteUrl)) {
    problems.push('website url');
  }

  for (const contact of sponsor.contacts) {
    const problem = contactProblem(contact);

    if (problem !== null) problems.push(problem);
  }

  return problems;
}

export interface ImportSummary {
  readonly sponsors: number;
  readonly contacts: number;
  readonly logos: number;
  readonly retiredDemoPartners: number;
}

type Db = PrismaClient | Prisma.TransactionClient;

async function importAccount(db: Db): Promise<{ id: string }> {
  // No password hash: the account exists for attribution only and can never be
  // signed in with.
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

async function importSponsor(
  db: Db,
  sponsor: SponsorSeed,
  actorId: string,
): Promise<{ contacts: number; logo: boolean }> {
  const fields = {
    displayName: sponsor.displayName,
    country: sponsor.country,
    kind: 'SPONSOR' as const,
    description: sponsor.description,
    websiteUrl: sponsor.websiteUrl,
    legalName: sponsor.displayName,
    updatedById: actorId,
  };

  const company = await db.company.upsert({
    where: { slug: sponsor.slug },
    create: { slug: sponsor.slug, createdById: actorId, ...fields },
    update: fields,
    select: { id: true },
  });

  // Channels are replaced as one list: the fixture is the whole truth, so a
  // channel removed from it disappears here too.
  await db.companyContact.deleteMany({ where: { companyId: company.id } });

  for (const [position, contact] of sponsor.contacts.entries()) {
    await db.companyContact.create({
      data: {
        companyId: company.id,
        kind: contact.kind,
        label: contact.label,
        value: contact.value,
        position,
      },
    });
  }

  const base64 = SPONSOR_LOGOS[sponsor.slug];

  if (base64 === undefined) return { contacts: sponsor.contacts.length, logo: false };

  const bytes = Buffer.from(base64, 'base64');
  const fieldsOfLogo = {
    contentType: 'image/jpeg',
    sizeBytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };

  await db.companyLogo.upsert({
    where: { companyId: company.id },
    create: { companyId: company.id, bytes, ...fieldsOfLogo },
    update: { bytes, ...fieldsOfLogo },
  });

  return { contacts: sponsor.contacts.length, logo: true };
}

/** Writes every sponsor in one transaction and reports what it wrote. */
export async function importSponsors(prisma: PrismaClient): Promise<ImportSummary> {
  const problems = SPONSORS.flatMap((sponsor) =>
    sponsorProblems(sponsor).map((problem) => `${sponsor.slug}: ${problem}`),
  );

  // Fail closed: a broken fixture never writes a half-imported company.
  if (problems.length > 0) throw new Error(`invalid sponsor fixture: ${problems.join(', ')}`);

  const now = new Date();

  return prisma.$transaction(
    async (tx) => {
      const actor = await importAccount(tx);
      let contacts = 0;
      let logos = 0;

      for (const sponsor of SPONSORS) {
        const result = await importSponsor(tx, sponsor, actor.id);
        contacts += result.contacts;
        if (result.logo) logos += 1;
      }

      // The placeholder partners step aside for the real sponsors; the rows stay
      // in the table (soft delete) so their history and audit trail remain.
      const retired = await tx.company.updateMany({
        where: { slug: { in: [...DEMO_PARTNER_SLUGS] }, deletedAt: null },
        data: { deletedAt: now, updatedById: actor.id },
      });

      return {
        sponsors: SPONSORS.length,
        contacts,
        logos,
        retiredDemoPartners: retired.count,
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
    const summary = await importSponsors(prisma);
    process.stdout.write(`sponsors imported: ${JSON.stringify(summary)}\n`);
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
