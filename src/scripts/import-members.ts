import 'reflect-metadata';

/**
 * Board member import (stage 30).
 *
 * Writes the five real members of the KFA board into the database with their
 * four-language role, the president's biography and every portrait.
 *
 * The script is safe to re-run:
 *
 * - it requires `--confirm`; anything else prints the usage and exits 2;
 * - every member is found by their full name, so a second run updates the same
 *   row instead of adding a twin;
 * - every text is checked against the same rules as the panel before a row is
 *   written: a malformed fixture fails the run before anything is written;
 * - it never deletes a member: a member removed in the panel stays removed.
 *
 * Run it inside the backend container (see docs/DEPLOY.md):
 *
 * ```sh
 * docker compose --env-file deploy/.env.production -f deploy/docker-compose.prod.yml \
 *   exec backend node dist/scripts/import-members.js --confirm
 * ```
 */
import { createHash } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import type { Prisma } from '@prisma/client';

import {
  MAX_MEMBER_BIO_LENGTH,
  MAX_MEMBER_NAME_LENGTH,
  MAX_MEMBER_POSITION,
  MAX_MEMBER_ROLE_LENGTH,
} from '../members/member.dto';
import { KFA_MEMBERS, type MemberSeed } from './member-data.fixtures';
import { MEMBER_PHOTOS } from './member-photos.fixtures';

/** The staff account every imported row is attributed to. It cannot sign in. */
export const IMPORT_USERNAME = 'kfa_members_import';
export const IMPORT_EMAIL = 'kfa-members-import@kfa.example';

export const USAGE = 'usage: node dist/scripts/import-members.js --confirm';

/** Control characters and the tag brackets; a biography may hold line breaks. */
const NOT_PLAIN_MULTILINE = /[\u0000-\u0009\u000b-\u001f\u007f<>]/;
/** The same rule for a single line: a line break is refused too. */
const NOT_PLAIN_LINE = /[\u0000-\u001f\u007f<>]/;

/** One line of plain text the panel would also accept. */
function validLine(value: string, max: number): boolean {
  return value.trim() !== '' && value.length <= max && !NOT_PLAIN_LINE.test(value);
}

/** One plain text that may hold line breaks the panel would also accept. */
function validText(value: string, max: number): boolean {
  return value.trim() !== '' && value.length <= max && !NOT_PLAIN_MULTILINE.test(value);
}

/** Every problem of one member, so a bad fixture fails before any write. */
export function memberProblems(member: MemberSeed): string[] {
  const problems: string[] = [];

  if (!validLine(member.fullName, MAX_MEMBER_NAME_LENGTH)) problems.push('full name');
  if (
    !Number.isInteger(member.position) ||
    member.position < 0 ||
    member.position > MAX_MEMBER_POSITION
  ) {
    problems.push('position');
  }

  const roles: readonly (readonly [string, string])[] = [
    ['role fa', member.roleFa],
    ['role en', member.roleEn],
    ['role tr', member.roleTr],
    ['role ar', member.roleAr],
  ];

  for (const [label, value] of roles) {
    if (!validLine(value, MAX_MEMBER_ROLE_LENGTH)) problems.push(label);
  }

  const bios: readonly (readonly [string, string | null])[] = [
    ['bio fa', member.bioFa],
    ['bio en', member.bioEn],
    ['bio tr', member.bioTr],
    ['bio ar', member.bioAr],
  ];

  for (const [label, value] of bios) {
    if (value !== null && !validText(value, MAX_MEMBER_BIO_LENGTH)) problems.push(label);
  }

  return problems;
}

export interface ImportSummary {
  readonly members: number;
  readonly photos: number;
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

async function importMember(
  db: Db,
  member: MemberSeed,
  actorId: string,
): Promise<{ photo: boolean }> {
  const fields = {
    fullName: member.fullName,
    position: member.position,
    roleFa: member.roleFa,
    roleEn: member.roleEn,
    roleTr: member.roleTr,
    roleAr: member.roleAr,
    bioFa: member.bioFa,
    bioEn: member.bioEn,
    bioTr: member.bioTr,
    bioAr: member.bioAr,
    updatedById: actorId,
  };

  // The full name is the natural key: a second run corrects the same person
  // instead of planting a twin, and a member renamed here would be added anew.
  const existing = await db.kfaMember.findFirst({
    where: { fullName: member.fullName },
    select: { id: true },
  });

  const row =
    existing === null
      ? await db.kfaMember.create({
          data: { ...fields, createdById: actorId },
          select: { id: true },
        })
      : await db.kfaMember.update({
          where: { id: existing.id },
          data: fields,
          select: { id: true },
        });

  const base64 = MEMBER_PHOTOS[member.photoKey];

  if (base64 === undefined) return { photo: false };

  const bytes = Buffer.from(base64, 'base64');
  const fieldsOfPhoto = {
    contentType: 'image/jpeg',
    sizeBytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };

  await db.kfaMemberPhoto.upsert({
    where: { memberId: row.id },
    create: { memberId: row.id, bytes, ...fieldsOfPhoto },
    update: { bytes, ...fieldsOfPhoto },
  });

  return { photo: true };
}

/** Writes every member in one transaction and reports what it wrote. */
export async function importMembers(prisma: PrismaClient): Promise<ImportSummary> {
  const problems = KFA_MEMBERS.flatMap((member) =>
    memberProblems(member).map((problem) => `${member.fullName}: ${problem}`),
  );

  // Fail closed: a broken fixture never writes a half-imported board.
  if (problems.length > 0) throw new Error(`invalid member fixture: ${problems.join(', ')}`);

  return prisma.$transaction(
    async (tx) => {
      const actor = await importAccount(tx);
      let photos = 0;

      for (const member of KFA_MEMBERS) {
        const result = await importMember(tx, member, actor.id);
        if (result.photo) photos += 1;
      }

      return { members: KFA_MEMBERS.length, photos };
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
    const summary = await importMembers(prisma);
    process.stdout.write(`members imported: ${JSON.stringify(summary)}\n`);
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
