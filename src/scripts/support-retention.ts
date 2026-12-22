import 'reflect-metadata';

/**
 * The 12-month support retention step (stage 16).
 *
 * A conversation, its messages and its attachment blobs are deleted once its
 * last activity is older than a year. The runtime role can never do this - it
 * has no DELETE on any of the three tables - so the step runs here, with the
 * break-glass (migrator) credentials, exactly like the owner-seat tool.
 *
 *   support-retention [--dry-run] [--limit=<n>]
 *
 * What it guarantees:
 *
 * - the age is measured from the last message, not from the open date, so an
 *   active conversation is never removed mid-thread;
 * - a thread whose attachment blobs cannot be deleted is skipped whole and
 *   reported, so the database never points at a blob nobody can find;
 * - the rows and the audit row (`support.thread_purged`) commit together: a
 *   purge nobody can account for does not happen;
 * - `--dry-run` only reports, and the command never touches anything else.
 */
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AuditService } from '../audit/audit.service';
import { ENV } from '../config/config.module';
import { loadEnv, type Env } from '../config/env';
import { PrismaService } from '../database/prisma.service';
import type { DocumentStorage } from '../documents/document-storage';
import { buildDocumentStorage } from '../documents/documents.module';

/** How long a conversation is kept after its last message. */
export const SUPPORT_RETENTION_MONTHS = 12;

/** Threads handled per batch; small enough to be re-runnable and observable. */
export const SUPPORT_RETENTION_BATCH = 50;

/** The audit action one purged conversation leaves behind. */
export const SUPPORT_RETENTION_ACTION = 'support.thread_purged';

/**
 * Twelve calendar months before `now`.
 *
 * Calendar months, not 365 days: a conversation opened on 3 March expires on
 * 3 March. The date is clamped so 29 February lands on 28 February in a
 * non-leap year instead of rolling into March.
 */
export function retentionCutoff(now: Date, months = SUPPORT_RETENTION_MONTHS): Date {
  const cutoff = new Date(now.getTime());
  const day = cutoff.getUTCDate();

  cutoff.setUTCDate(1);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - months);
  cutoff.setUTCDate(Math.min(day, daysInMonth(cutoff)));

  return cutoff;
}

function daysInMonth(date: Date): number {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
}

export interface RetentionArgs {
  readonly dryRun: boolean;
  readonly limit: number;
}

/** Two flags, no positional arguments, and every unknown flag is refused. */
export function parseRetentionArgs(
  argv: readonly string[],
): RetentionArgs | { readonly error: string } {
  let dryRun = false;
  let limit = SUPPORT_RETENTION_BATCH;

  for (const argument of argv) {
    if (argument === '--dry-run') {
      dryRun = true;
      continue;
    }

    const batch = /^--limit=(\d{1,3})$/u.exec(argument);

    if (batch === null) return { error: `unknown argument: ${argument}` };

    const value = Number(batch[1]);

    if (!Number.isInteger(value) || value < 1 || value > 500) {
      return { error: '--limit must be between 1 and 500' };
    }

    limit = value;
  }

  return { dryRun, limit };
}

/**
 * The validated environment, with Prisma pointed at the break-glass role.
 * An explicit `MIGRATION_DATABASE_URL` (or `DATABASE_URL`) in the process
 * environment wins over the `.env` file.
 */
export function retentionEnv(): Env {
  const explicit = process.env['MIGRATION_DATABASE_URL'] ?? process.env['DATABASE_URL'];
  const base = loadEnv();

  if (explicit !== undefined) process.env['DATABASE_URL'] = explicit;

  return Object.freeze({
    ...base,
    DATABASE_URL: explicit ?? base.MIGRATION_DATABASE_URL ?? base.DATABASE_URL,
  });
}

/** The bucket, or null when the deployment has none (then nothing is purged). */
export function retentionStorage(env: Env): DocumentStorage | null {
  return env.S3_BUCKET === undefined ? null : buildDocumentStorage(env);
}

@Module({
  providers: [
    { provide: ENV, useFactory: retentionEnv },
    { provide: PrismaService, useFactory: (env: Env) => new PrismaService(env), inject: [ENV] },
    {
      provide: AuditService,
      useFactory: (prisma: PrismaService, env: Env) => new AuditService(prisma, env),
      inject: [PrismaService, ENV],
    },
  ],
})
class SupportRetentionModule {}

interface PurgeSummary {
  threads: number;
  messages: number;
  attachments: number;
  skipped: number;
  failed: number;
}

async function run(args: RetentionArgs): Promise<number> {
  const app = await NestFactory.createApplicationContext(SupportRetentionModule, { logger: false });

  try {
    const prisma = app.get(PrismaService);
    const env = app.get<Env>(ENV);
    const audit = app.get(AuditService);
    const storage = retentionStorage(env);
    const cutoff = retentionCutoff(new Date());
    const summary = { threads: 0, messages: 0, attachments: 0, skipped: 0, failed: 0 };

    if (args.dryRun) {
      const due = await prisma.supportThread.count({ where: { lastMessageAt: { lt: cutoff } } });
      process.stdout.write(
        `dry run: ${due} conversation(s) older than ${cutoff.toISOString()} would be purged\n`,
      );

      return 0;
    }

    for (;;) {
      const threads = await prisma.supportThread.findMany({
        where: { lastMessageAt: { lt: cutoff } },
        orderBy: [{ lastMessageAt: 'asc' }, { id: 'asc' }],
        take: args.limit,
        select: { id: true },
      });

      if (threads.length === 0) break;

      let removed = 0;

      for (const thread of threads) {
        const purged = await purgeThread({ prisma, audit, storage }, thread.id, summary);

        if (purged) removed += 1;
      }

      // A batch where nothing could be removed would come back unchanged; stop
      // instead of spinning, and let the operator read the report.
      if (removed === 0) break;
    }

    process.stdout.write(
      `purged ${summary.threads} conversation(s): ${summary.messages} message(s), ${summary.attachments} attachment(s)` +
        `; skipped ${summary.skipped}, failed ${summary.failed}\n`,
    );

    return summary.failed === 0 ? 0 : 1;
  } finally {
    await app.close();
  }
}

/**
 * Removes one conversation and its blobs. `false` means "nothing was removed":
 * the caller counts that as a skip and the batch loop may then stop.
 */
async function purgeThread(
  deps: {
    readonly prisma: PrismaService;
    readonly audit: AuditService;
    readonly storage: DocumentStorage | null;
  },
  threadId: string,
  summary: PurgeSummary,
): Promise<boolean> {
  const attachments = await deps.prisma.supportAttachment.findMany({
    where: { threadId },
    select: { objectKey: true },
  });

  // No bucket, no purge: deleting the rows would leave encrypted blobs nobody
  // could ever find again.
  if (attachments.length > 0 && deps.storage === null) {
    summary.skipped += 1;
    process.stderr.write(`skipped ${threadId}: object storage is not configured\n`);

    return false;
  }

  try {
    for (const attachment of attachments) {
      await deps.storage?.delete(attachment.objectKey);
    }
  } catch {
    summary.failed += 1;
    process.stderr.write(`failed ${threadId}: an attachment could not be deleted\n`);

    return false;
  }

  try {
    await deps.prisma.$transaction(
      async (tx) => {
        const attachmentsRemoved = await tx.supportAttachment.deleteMany({ where: { threadId } });
        const messagesRemoved = await tx.supportMessage.deleteMany({ where: { threadId } });
        const threadsRemoved = await tx.supportThread.deleteMany({ where: { id: threadId } });

        await deps.audit.record(
          {
            action: SUPPORT_RETENTION_ACTION,
            targetType: 'support_thread',
            targetId: threadId,
            metadata: {
              months: SUPPORT_RETENTION_MONTHS,
              messages: messagesRemoved.count,
              attachments: attachmentsRemoved.count,
            },
          },
          tx,
        );

        summary.messages += messagesRemoved.count;
        summary.attachments += attachmentsRemoved.count;
        summary.threads += threadsRemoved.count;
      },
      { maxWait: 5_000, timeout: 30_000 },
    );

    return true;
  } catch {
    summary.failed += 1;
    process.stderr.write(`failed ${threadId}: the rows could not be removed\n`);

    return false;
  }
}

async function main(): Promise<number> {
  const args = parseRetentionArgs(process.argv.slice(2));

  if ('error' in args) {
    process.stderr.write(`refused: ${args.error}\n`);

    return 2;
  }

  try {
    return await run(args);
  } catch (error) {
    // No message from the error: it can name a bucket, a key or a connection.
    process.stderr.write(
      `failed: the retention step stopped (${error instanceof Error ? error.name : 'Error'})\n`,
    );

    return 1;
  }
}

if (require.main === module) {
  void main().then((code) => {
    process.exitCode = code;
  });
}
