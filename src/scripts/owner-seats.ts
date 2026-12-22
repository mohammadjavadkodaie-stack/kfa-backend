import 'reflect-metadata';

/**
 * Owner-seat operator CLI (stage 15).
 *
 * The site has two owners with identical powers, and neither seat can be created,
 * moved, reset or removed through HTTP: every owner-level action in the API
 * refuses an OWNER as a target, and `owner.grant` is refused for every caller.
 * This tool is the only way a seat changes, and it connects with the break-glass
 * (migrator) credentials for that reason.
 *
 * Commands (each one-shot; nothing runs automatically):
 *
 *   owner-seats provision --seat <primary|emergency> --email <addr> --username <name> --password-stdin
 *   owner-seats confirm   --seat <primary|emergency> --code <six digits>
 *   owner-seats rotate-password --seat <primary|emergency> --password-stdin
 *   owner-seats rotate-totp     --seat <primary|emergency>
 *   owner-seats disable|enable  --seat <primary|emergency>
 *   owner-seats status
 *
 * Two rules shape the flow:
 *
 * - the TOTP secret is printed exactly once and never stored in plaintext, so
 *   `confirm` is a second run with a code from the owner's own app: the tool
 *   never learns the factor and never fakes a verification;
 * - every change appends an audit row and leaves an in-site notice with the same
 *   closed action vocabulary the panel renders, so the *other* owner hears about
 *   it the next time they look.
 */
import { readFileSync } from 'node:fs';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PrismaService } from '../database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { PasswordService } from '../auth/password/password.service';
import { validatePassword } from '../auth/password/password.policy';
import { maskEmail, normalizeEmail } from '../auth/email/email';
import { Role } from '../auth/roles';
import { generateRecoveryCodes, hashRecoveryCode } from '../auth/totp/recovery-codes';
import { base32Encode, buildOtpauthUri, generateTotpSecret, verifyTotp } from '../auth/totp/totp';
import { decryptTotpSecret, encryptTotpSecret } from '../auth/totp/totp-secret-box';
import { TOTP_ENC_KEY_BYTES } from '../config/env';
import { ENV } from '../config/config.module';
import { loadEnv, type Env } from '../config/env';
import {
  OWNER_SEATS,
  ownerSeatOf,
  parseOwnerSeat,
  seatIsFree,
  type OwnerSeat,
} from '../ownership/owner-seats';

/** Recorded as the actor of every CLI change: an operator, not an account. */
export const OWNER_SEATS_ACTOR_ROLE = 'system:owner-seats-cli';
const ISSUER = 'KFA';
const RECOVERY_CODE_COUNT = 10;

export type OwnerSeatsCommand =
  | {
      readonly command: 'provision';
      readonly seat: OwnerSeat;
      readonly email: string;
      readonly username: string;
    }
  | { readonly command: 'confirm'; readonly seat: OwnerSeat; readonly code: string }
  | { readonly command: 'rotate-password'; readonly seat: OwnerSeat }
  | { readonly command: 'rotate-totp'; readonly seat: OwnerSeat }
  | { readonly command: 'disable' | 'enable'; readonly seat: OwnerSeat }
  | { readonly command: 'status' }
  | { readonly error: string };

const COMMANDS = [
  'provision',
  'confirm',
  'rotate-password',
  'rotate-totp',
  'disable',
  'enable',
  'status',
] as const;

/**
 * Parses argv. A missing value, an unknown command or an unknown flag is a
 * refusal with a short reason - operator input is never echoed back.
 */
export function parseOwnerSeatsArgs(argv: readonly string[]): OwnerSeatsCommand {
  const [command, ...rest] = argv;

  if (command === undefined) return { error: 'a command is required' };
  if (!COMMANDS.includes(command as (typeof COMMANDS)[number])) return { error: 'unknown command' };

  const flags = new Map<string, string>();
  for (let index = 0; index < rest.length; index += 1) {
    const flag = rest[index];

    if (flag === undefined) break;
    if (!flag.startsWith('--')) return { error: 'unexpected argument' };

    const name = flag.slice(2);

    if (name === 'password-stdin') {
      flags.set(name, 'true');
      continue;
    }

    const value = rest[index + 1];

    if (value === undefined || value.startsWith('--')) return { error: `${flag} requires a value` };

    flags.set(name, value);
    index += 1;
  }

  if (command === 'status') {
    return flags.size === 0 ? { command: 'status' } : { error: 'status takes no flags' };
  }

  const seat = parseOwnerSeat(flags.get('seat'));

  if (seat === null) return { error: `--seat must be one of ${OWNER_SEATS.join(', ')}` };

  if (command === 'provision') {
    const email = normalizeEmail(flags.get('email') ?? '');
    const username = flags.get('username') ?? '';

    if (email === null) return { error: '--email must be a valid address' };
    if (!/^[a-z0-9_]{3,30}$/u.test(username))
      return { error: '--username must be 3-30 characters' };
    if (flags.get('password-stdin') !== 'true') return { error: '--password-stdin is required' };

    return { command: 'provision', seat, email, username };
  }

  if (command === 'confirm') {
    const code = flags.get('code') ?? '';

    return /^[0-9]{6}$/u.test(code)
      ? { command: 'confirm', seat, code }
      : { error: '--code must be six digits' };
  }

  if (command === 'rotate-password') {
    return flags.get('password-stdin') === 'true'
      ? { command: 'rotate-password', seat }
      : { error: '--password-stdin is required' };
  }

  return command === 'rotate-totp' || command === 'disable' || command === 'enable'
    ? { command, seat }
    : { error: 'unknown command' };
}

/** The password arrives on stdin, never as an argument: argv is world-readable. */
export function readPasswordFromStdin(): string {
  return readFileSync(0, 'utf8').replace(/\r?\n$/u, '');
}

export interface OwnerSeatRow {
  readonly id: string;
  readonly username: string;
  readonly email: string | null;
  readonly status: 'ACTIVE' | 'BLOCKED';
  readonly isEmergencyOwner: boolean;
}

export type ProvisionOutcome =
  | { readonly status: 'provisioned'; readonly secretBase32: string; readonly otpauthUri: string }
  | { readonly status: 'seat_taken' | 'account_taken' | 'weak_password'; readonly reason?: string };

/**
 * Creates one seat and its *pending* second factor.
 *
 * The seat is only written when it is free: the CLI checks the two owners first
 * and the database refuses a third row anyway. The password is hashed with the
 * same service the API uses, the address is stored verified (the operator typed
 * it - there is no mailbox to prove it against), and the TOTP secret is returned
 * once so the owner can scan it. Nothing is printed by this function.
 */
export async function provisionSeat(
  deps: { prisma: PrismaService; password: PasswordService; env: Env },
  input: { seat: OwnerSeat; email: string; username: string; password: string },
): Promise<ProvisionOutcome> {
  const owners = await deps.prisma.user.findMany({
    where: { role: 'OWNER' },
    select: { id: true, username: true, email: true, status: true, isEmergencyOwner: true },
  });
  const seats = owners
    .map((owner) => ownerSeatOf({ role: 'OWNER', isEmergencyOwner: owner.isEmergencyOwner }))
    .filter((seat): seat is OwnerSeat => seat !== null);

  if (!seatIsFree(seats, input.seat)) return { status: 'seat_taken' };

  const policy = validatePassword(input.password, { email: input.email, username: input.username });
  if (!policy.ok) return { status: 'weak_password', reason: policy.reason };

  const existing = await deps.prisma.user.findFirst({
    where: { OR: [{ email: input.email }, { username: input.username }] },
    select: { id: true },
  });

  if (existing !== null) return { status: 'account_taken' };

  const passwordHash = await deps.password.hash(input.password);
  const key = requireKey(deps.env);
  const now = new Date();

  const created = await deps.prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        username: input.username,
        email: input.email,
        emailVerifiedAt: now,
        passwordHash,
        role: Role.OWNER,
        isEmergencyOwner: input.seat === 'emergency',
      },
      select: { id: true },
    });

    const secret = generateTotpSecret();
    await tx.totpCredential.create({
      data: { userId: user.id, secretEnc: encryptTotpSecret(secret, key, user.id) },
    });

    return { id: user.id, secretBase32: base32Encode(secret) };
  });

  await audit(deps, 'owner.seat.provisioned', {
    seat: input.seat,
    email: maskEmail(input.email),
  });
  await noticeOtherOwners(deps.prisma, created.id);

  return {
    status: 'provisioned',
    secretBase32: created.secretBase32,
    otpauthUri: buildOtpauthUri({
      issuer: ISSUER,
      label: `${input.username} (${input.seat})`,
      secretBase32: created.secretBase32,
    }),
  };
}

export type ConfirmOutcome =
  | { readonly status: 'confirmed'; readonly recoveryCodes: string[] }
  | { readonly status: 'no_seat' | 'no_pending' | 'wrong_code' };

/**
 * Turns the pending factor into an active one, with the owner's own code.
 *
 * The recovery codes exist only here, once: they are generated, hashed and shown
 * in the same run, and the plaintext is never written anywhere.
 */
export async function confirmSeat(
  deps: { prisma: PrismaService; env: Env },
  input: { seat: OwnerSeat; code: string; nowMs?: number },
): Promise<ConfirmOutcome> {
  const owner = await findSeat(deps.prisma, input.seat);

  if (owner === null) return { status: 'no_seat' };

  const key = requireKey(deps.env);
  const credential = await deps.prisma.totpCredential.findUnique({
    where: { userId: owner.id },
    select: { secretEnc: true, confirmedAt: true },
  });

  if (credential === null || credential.confirmedAt !== null) return { status: 'no_pending' };

  const step = verifyTotp(
    decryptTotpSecret(credential.secretEnc, key, owner.id),
    input.code,
    input.nowMs ?? Date.now(),
  );

  if (step === null) return { status: 'wrong_code' };

  const recoveryCodes = generateRecoveryCodes(RECOVERY_CODE_COUNT);
  const codeHashes = recoveryCodes.map((code) => hashRecoveryCode(code, key));

  const updated = await deps.prisma.$transaction(async (tx) => {
    const claimed = await tx.totpCredential.updateMany({
      where: { userId: owner.id, confirmedAt: null },
      data: { confirmedAt: new Date(), lastUsedStep: BigInt(step) },
    });

    if (claimed.count !== 1) return false;

    await tx.recoveryCode.deleteMany({ where: { userId: owner.id } });
    await tx.recoveryCode.createMany({
      data: codeHashes.map((codeHash) => ({ userId: owner.id, codeHash })),
    });

    return true;
  });

  if (!updated) return { status: 'no_pending' };

  await audit(deps, 'owner.seat.confirmed', {
    seat: input.seat,
    recoveryCodes: recoveryCodes.length,
  });

  return { status: 'confirmed', recoveryCodes };
}

/** A new password for one seat; every session of that account is cut at once. */
export async function rotateSeatPassword(
  deps: { prisma: PrismaService; password: PasswordService; env: Env },
  input: { seat: OwnerSeat; password: string },
): Promise<'rotated' | 'no_seat' | 'weak_password'> {
  const owner = await findSeat(deps.prisma, input.seat);

  if (owner === null) return 'no_seat';

  const policy = validatePassword(input.password, { email: owner.email, username: owner.username });
  if (!policy.ok) return 'weak_password';

  const passwordHash = await deps.password.hash(input.password);
  const now = new Date();

  await deps.prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: owner.id }, data: { passwordHash } });
    await tx.session.updateMany({
      where: { userId: owner.id, revokedAt: null },
      data: { revokedAt: now, revokedReason: 'owner_rotation' },
    });
  });

  await audit(deps, 'owner.seat.password_rotated', { seat: input.seat });
  await noticeOtherOwners(deps.prisma, owner.id);

  return 'rotated';
}

export type RotateTotpOutcome =
  | { readonly status: 'rotating'; readonly secretBase32: string; readonly otpauthUri: string }
  | { readonly status: 'no_seat' };

/**
 * Replaces the second factor: the old credential and its recovery codes are
 * removed and a fresh, unconfirmed one is written, so the seat is unusable until
 * `confirm` runs with a code from the new secret. The operator never sees a code,
 * only the secret the owner scans.
 */
export async function rotateSeatTotp(
  deps: { prisma: PrismaService; env: Env },
  input: { seat: OwnerSeat },
): Promise<RotateTotpOutcome> {
  const owner = await findSeat(deps.prisma, input.seat);

  if (owner === null) return { status: 'no_seat' };

  const key = requireKey(deps.env);
  const secret = generateTotpSecret();
  const secretBase32 = base32Encode(secret);

  await deps.prisma.$transaction(async (tx) => {
    await tx.recoveryCode.deleteMany({ where: { userId: owner.id } });
    await tx.totpCredential.deleteMany({ where: { userId: owner.id } });
    await tx.totpCredential.create({
      data: { userId: owner.id, secretEnc: encryptTotpSecret(secret, key, owner.id) },
    });
  });

  await audit(deps, 'owner.seat.totp_rotated', { seat: input.seat });
  await noticeOtherOwners(deps.prisma, owner.id);

  return {
    status: 'rotating',
    secretBase32,
    otpauthUri: buildOtpauthUri({
      issuer: ISSUER,
      label: `${owner.username} (${input.seat})`,
      secretBase32,
    }),
  };
}

/** Disables a seat (recoverable) and cuts its sessions; `enable` reverses it. */
export async function setSeatEnabled(
  deps: { prisma: PrismaService; env: Env },
  input: { seat: OwnerSeat; enabled: boolean },
): Promise<'updated' | 'no_seat'> {
  const owner = await findSeat(deps.prisma, input.seat);

  if (owner === null) return 'no_seat';

  const now = new Date();

  await deps.prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: owner.id },
      data: { status: input.enabled ? 'ACTIVE' : 'BLOCKED' },
    });

    if (!input.enabled) {
      await tx.session.updateMany({
        where: { userId: owner.id, revokedAt: null },
        data: { revokedAt: now, revokedReason: 'owner_disabled' },
      });
    }
  });

  await audit(deps, input.enabled ? 'owner.seat.enabled' : 'owner.seat.disabled', {
    seat: input.seat,
  });
  await noticeOtherOwners(deps.prisma, owner.id);

  return 'updated';
}

export interface SeatStatusRow {
  readonly seat: OwnerSeat;
  readonly username: string;
  readonly email: string | null;
  readonly status: 'ACTIVE' | 'BLOCKED';
  readonly secondFactor: 'enrolled' | 'pending';
}

/** What `status` prints: no secret, no hash, no recovery code. */
export async function listSeats(prisma: PrismaService): Promise<readonly SeatStatusRow[]> {
  const owners = await prisma.user.findMany({
    where: { role: 'OWNER' },
    select: {
      username: true,
      email: true,
      status: true,
      isEmergencyOwner: true,
      totpCredential: { select: { confirmedAt: true } },
    },
  });

  return owners.flatMap((owner) => {
    const seat = ownerSeatOf({ role: 'OWNER', isEmergencyOwner: owner.isEmergencyOwner });

    return seat === null
      ? []
      : [
          {
            seat,
            username: owner.username,
            email: owner.email,
            status: owner.status,
            secondFactor: owner.totpCredential?.confirmedAt == null ? 'pending' : 'enrolled',
          } satisfies SeatStatusRow,
        ];
  });
}

async function findSeat(prisma: PrismaService, seat: OwnerSeat): Promise<OwnerSeatRow | null> {
  const owner = await prisma.user.findFirst({
    where: { role: 'OWNER', isEmergencyOwner: seat === 'emergency' },
    select: {
      id: true,
      username: true,
      email: true,
      status: true,
      isEmergencyOwner: true,
    },
  });

  return owner;
}

/**
 * The validated environment, with Prisma pointed at the break-glass role.
 *
 * An explicit `MIGRATION_DATABASE_URL` (or `DATABASE_URL`) in the process
 * environment wins over the `.env` file: the operator who prefixes the command
 * with a URL means that database, and a loaded file must not quietly redirect a
 * break-glass tool at the runtime role.
 */
export function scriptEnv(): Env {
  // Read the shell's own value first: `.env` is loaded below and would otherwise
  // overwrite a URL the operator prefixed the command with.
  const explicit = process.env['MIGRATION_DATABASE_URL'] ?? process.env['DATABASE_URL'];
  const base = loadEnv();

  // A break-glass tool must not silently fall back to the runtime role: whatever
  // the operator prefixed the command with becomes the URL every provider in this
  // process sees.
  if (explicit !== undefined) process.env['DATABASE_URL'] = explicit;

  return Object.freeze({
    ...base,
    DATABASE_URL: explicit ?? base.MIGRATION_DATABASE_URL ?? base.DATABASE_URL,
  });
}

function requireKey(env: Env): Buffer {
  const key = env.TOTP_ENC_KEY === undefined ? null : Buffer.from(env.TOTP_ENC_KEY, 'base64url');

  if (key === null || key.length !== TOTP_ENC_KEY_BYTES)
    throw new Error('TOTP_ENC_KEY is required for owner-seat provisioning');

  return key;
}

async function audit(
  deps: { prisma: PrismaService },
  action: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  const auditService = new AuditService(deps.prisma, {
    AUDIT_HMAC_KEY: process.env['AUDIT_HMAC_KEY'] ?? '',
  } as Env);

  await auditService.record({ action, actorRole: OWNER_SEATS_ACTOR_ROLE, metadata });
}

/**
 * One in-site notice for the other owner, with the closed action vocabulary the
 * panel already renders. Best effort: a failure is reported on stderr and never
 * undoes the change that already happened.
 */
async function noticeOtherOwners(prisma: PrismaService, actorId: string): Promise<void> {
  try {
    const others = await prisma.user.findMany({
      where: { role: 'OWNER', status: 'ACTIVE', id: { not: actorId } },
      select: { id: true },
    });

    if (others.length === 0) return;

    await prisma.notification.createMany({
      data: others.map((owner) => ({
        userId: owner.id,
        kind: 'owner_sensitive_action',
        params: { action: 'owner_seat_changed' },
      })),
    });
  } catch {
    process.stderr.write('warning: the other owner could not be notified\n');
  }
}

/**
 * The wiring this CLI needs and nothing else: no HTTP server, no Redis, and no
 * provider that dials anything at boot. `PrismaService` is built from the script
 * environment (break-glass credentials), while the audit service is wired exactly
 * like the API module.
 */
@Module({
  providers: [
    { provide: ENV, useFactory: scriptEnv },
    { provide: PrismaService, useFactory: (env: Env) => new PrismaService(env), inject: [ENV] },
    AuditService,
    PasswordService,
  ],
})
class OwnerSeatsModule {}

/** Runs one command against the break-glass connection and prints the result. */
async function main(): Promise<number> {
  const parsed = parseOwnerSeatsArgs(process.argv.slice(2));

  if ('error' in parsed) {
    process.stderr.write(`refused: ${parsed.error}\n`);

    return 2;
  }

  const app = await NestFactory.createApplicationContext(OwnerSeatsModule, { logger: false });

  try {
    const prisma = app.get(PrismaService);
    const password = app.get(PasswordService);
    const env = app.get<Pick<Env, 'TOTP_ENC_KEY'>>(ENV) as Env;

    if (parsed.command === 'status') {
      const rows = await listSeats(prisma);

      for (const row of rows)
        process.stdout.write(
          `${row.seat}: ${row.username} (${row.email ?? 'no email'}) ${row.status} factor=${row.secondFactor}\n`,
        );

      if (rows.length < OWNER_SEATS.length) process.stdout.write('one seat is still free\n');

      return 0;
    }

    if (parsed.command === 'provision') {
      const outcome = await provisionSeat(
        { prisma, password, env },
        {
          seat: parsed.seat,
          email: parsed.email,
          username: parsed.username,
          password: readPasswordFromStdin(),
        },
      );

      if (outcome.status !== 'provisioned') {
        process.stderr.write(`refused: ${outcome.status}\n`);

        return 1;
      }

      process.stdout.write(
        `seat provisioned. scan this once, it is never shown again:\n${outcome.otpauthUri}\nsecret: ${outcome.secretBase32}\nnext: owner-seats confirm --seat ${parsed.seat} --code <six digits>\n`,
      );

      return 0;
    }

    if (parsed.command === 'confirm') {
      const outcome = await confirmSeat({ prisma, env }, { seat: parsed.seat, code: parsed.code });

      if (outcome.status !== 'confirmed') {
        process.stderr.write(`refused: ${outcome.status}\n`);

        return 1;
      }

      process.stdout.write(
        `second factor active. recovery codes, shown once:\n${outcome.recoveryCodes.join('\n')}\n`,
      );

      return 0;
    }

    if (parsed.command === 'rotate-password') {
      const outcome = await rotateSeatPassword(
        { prisma, password, env },
        { seat: parsed.seat, password: readPasswordFromStdin() },
      );

      process.stdout.write(`${outcome}\n`);

      return outcome === 'rotated' ? 0 : 1;
    }

    if (parsed.command === 'rotate-totp') {
      const outcome = await rotateSeatTotp({ prisma, env }, { seat: parsed.seat });

      if (outcome.status !== 'rotating') {
        process.stderr.write(`refused: ${outcome.status}\n`);

        return 1;
      }

      process.stdout.write(
        `new secret, shown once:\n${outcome.otpauthUri}\nsecret: ${outcome.secretBase32}\nnext: owner-seats confirm --seat ${parsed.seat} --code <six digits>\n`,
      );

      return 0;
    }

    const outcome = await setSeatEnabled(
      { prisma, env },
      { seat: parsed.seat, enabled: parsed.command === 'enable' },
    );

    process.stdout.write(`${outcome}\n`);

    return outcome === 'updated' ? 0 : 1;
  } finally {
    await app.close();
  }
}

/** Only the compiled entry point runs: importing this file in a test does nothing. */
if (process.argv[1]?.endsWith('owner-seats.js') === true) {
  void main().then((code) => process.exit(code));
}
