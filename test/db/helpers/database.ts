import { PrismaClient } from '@prisma/client';
import { AuditService } from '../../../src/audit/audit.service';
import type { Env } from '../../../src/config/env';
import type { PrismaService } from '../../../src/database/prisma.service';

/**
 * Database-backed suites are opt-in: they run only when DATABASE_URL_TEST is
 * set (point it at the `kfa_app` runtime role, never the migrator). Without it
 * every `describeWithDatabase` block is reported as skipped.
 */
export const TEST_DATABASE_URL = process.env.DATABASE_URL_TEST;

export const TEST_AUDIT_HMAC_KEY = 'db-test-audit-hmac-key-0123456789';

export const describeWithDatabase = TEST_DATABASE_URL ? describe : describe.skip;

export function createTestPrisma(): PrismaClient {
  if (!TEST_DATABASE_URL) {
    throw new Error('DATABASE_URL_TEST is required to run database suites');
  }

  return new PrismaClient({
    datasourceUrl: TEST_DATABASE_URL,
    log: [],
    errorFormat: 'minimal',
  });
}

/**
 * The owner row may only be written by a role other than `kfa_app`, so a suite
 * that has to seed or repair one needs a second, privileged connection: point
 * `DATABASE_URL_TEST_BREAK_GLASS` at `kfa_migrator` (or the local superuser)
 * and keep `DATABASE_URL_TEST` on `kfa_app` for the assertions.
 */
export const TEST_BREAK_GLASS_URL = process.env.DATABASE_URL_TEST_BREAK_GLASS;

export const describeWithBreakGlass =
  TEST_DATABASE_URL && TEST_BREAK_GLASS_URL ? describe : describe.skip;

export function createBreakGlassPrisma(): PrismaClient {
  if (!TEST_BREAK_GLASS_URL) {
    throw new Error('DATABASE_URL_TEST_BREAK_GLASS is required for break-glass writes');
  }

  return new PrismaClient({
    datasourceUrl: TEST_BREAK_GLASS_URL,
    log: [],
    errorFormat: 'minimal',
  });
}

export function createTestAuditService(prisma: PrismaClient): AuditService {
  return new AuditService(
    prisma as unknown as PrismaService,
    {
      AUDIT_HMAC_KEY: TEST_AUDIT_HMAC_KEY,
    } as Env,
  );
}

/**
 * Runs a cleanup that has to remove a row the schema protects.
 *
 * The owner seat trigger refuses to delete an owner row for every role, and the
 * billing trigger refuses to delete financial history. A suite that seeds such a
 * row still has to remove its own fixture, so it lifts the table's user triggers
 * for the length of one statement - the same thing
 * `owner-seats.e2e-spec.ts` does - and puts them back in a `finally`, so a
 * failing assertion can never leave the protection off. It runs on the
 * break-glass connection, which owns the table.
 */
export async function withoutRowGuards<T>(
  client: PrismaClient,
  tables: readonly string[],
  work: () => Promise<T>,
): Promise<T> {
  for (const table of tables) {
    await client.$executeRawUnsafe(`ALTER TABLE "${table}" DISABLE TRIGGER USER`);
  }

  try {
    return await work();
  } finally {
    for (const table of tables) {
      await client.$executeRawUnsafe(`ALTER TABLE "${table}" ENABLE TRIGGER USER`);
    }
  }
}
