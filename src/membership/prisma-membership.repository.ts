import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { CARD_SERIAL_PREFIX } from './membership.constants';
import type {
  AthleteIdentity,
  CardHolder,
  CardWithContext,
  CompetitionPeriodRecord,
  MembershipCardRecord,
  MembershipRepository,
  NewCard,
  NewPeriod,
} from './membership.repository';

/**
 * Prisma-backed storage of the card, the period and the national-id envelope.
 *
 * Two details are deliberate:
 *
 * - the serial comes from `membership_card_serial_seq`, a sequence the runtime
 *   role may only advance, so two concurrent issues can never share a number;
 * - nothing here deletes a row. Closing a period and revoking a card are stamps,
 *   which is why the migration grants no DELETE to the runtime role.
 */

const IDENTITY_FIELDS = {
  id: true,
  legalFirstName: true,
  legalLastName: true,
  reviewStatus: true,
  nationalIdCiphertext: true,
  nationalIdWrappedDek: true,
  nationalIdIv: true,
  nationalIdAuthTag: true,
  nationalIdKeyId: true,
  nationalIdUpdatedAt: true,
} as const;

const PERIOD_FIELDS = {
  id: true,
  title: true,
  startsOn: true,
  endsOn: true,
  status: true,
  createdAt: true,
  closedAt: true,
} as const;

const CARD_FIELDS = {
  id: true,
  athleteProfileId: true,
  competitionPeriodId: true,
  serial: true,
  code: true,
  status: true,
  issuedAt: true,
  revokedAt: true,
  revokedReason: true,
} as const;

const CARD_WITH_CONTEXT = {
  ...CARD_FIELDS,
  competitionPeriod: { select: PERIOD_FIELDS },
  athleteProfile: { select: { id: true, legalFirstName: true, legalLastName: true } },
} as const;

type PeriodRow = Prisma.CompetitionPeriodGetPayload<{ select: typeof PERIOD_FIELDS }>;
type CardRow = Prisma.MembershipCardGetPayload<{ select: typeof CARD_FIELDS }>;
type CardWithContextRow = Prisma.MembershipCardGetPayload<{ select: typeof CARD_WITH_CONTEXT }>;

/** A `DATE` column arrives as midnight UTC; the card only ever needs the day. */
function isoDay(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function toPeriod(row: PeriodRow): CompetitionPeriodRecord {
  return {
    id: row.id,
    title: row.title,
    startsOn: isoDay(row.startsOn),
    endsOn: isoDay(row.endsOn),
    status: row.status,
    createdAt: row.createdAt,
    closedAt: row.closedAt,
  };
}

function toCard(row: CardRow): MembershipCardRecord {
  return {
    id: row.id,
    athleteProfileId: row.athleteProfileId,
    competitionPeriodId: row.competitionPeriodId,
    serial: row.serial,
    code: row.code,
    status: row.status,
    issuedAt: row.issuedAt,
    revokedAt: row.revokedAt,
    revokedReason: row.revokedReason,
  };
}

function toCardWithContext(row: CardWithContextRow): CardWithContext {
  const holder: CardHolder = {
    profileId: row.athleteProfile.id,
    legalFirstName: row.athleteProfile.legalFirstName,
    legalLastName: row.athleteProfile.legalLastName,
  };

  return { ...toCard(row), period: toPeriod(row.competitionPeriod), holder };
}

@Injectable()
export class PrismaMembershipRepository implements MembershipRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findIdentityByUserId(userId: string): Promise<AthleteIdentity | null> {
    const row = await this.prisma.athleteProfile.findUnique({
      where: { userId },
      select: IDENTITY_FIELDS,
    });

    if (row === null) return null;

    // The five envelope columns are all-or-none (a CHECK in the database says so),
    // so one null means there is no number at all.
    const nationalId =
      row.nationalIdCiphertext === null ||
      row.nationalIdWrappedDek === null ||
      row.nationalIdIv === null ||
      row.nationalIdAuthTag === null ||
      row.nationalIdKeyId === null
        ? null
        : {
            // Prisma types a `Bytes` column as `Uint8Array`; the envelope works on
            // `Buffer`, which is the same bytes with the node helpers attached.
            ciphertext: Buffer.from(row.nationalIdCiphertext),
            wrappedDek: Buffer.from(row.nationalIdWrappedDek),
            iv: Buffer.from(row.nationalIdIv),
            authTag: Buffer.from(row.nationalIdAuthTag),
            keyId: row.nationalIdKeyId,
          };

    return {
      profileId: row.id,
      legalFirstName: row.legalFirstName,
      legalLastName: row.legalLastName,
      reviewStatus: row.reviewStatus,
      nationalId,
      nationalIdUpdatedAt: row.nationalIdUpdatedAt,
    };
  }

  async saveNationalId(
    athleteProfileId: string,
    envelope: {
      ciphertext: Buffer;
      wrappedDek: Buffer;
      iv: Buffer;
      authTag: Buffer;
      keyId: string;
      updatedAt: Date;
    } | null,
    tx?: Prisma.TransactionClient,
  ): Promise<number> {
    const client = tx ?? this.prisma;
    const { count } = await client.athleteProfile.updateMany({
      where: { id: athleteProfileId },
      data:
        envelope === null
          ? {
              nationalIdCiphertext: null,
              nationalIdWrappedDek: null,
              nationalIdIv: null,
              nationalIdAuthTag: null,
              nationalIdKeyId: null,
              nationalIdUpdatedAt: null,
            }
          : {
              // `Bytes` columns take a plain Uint8Array; the copy also keeps the
              // caller's buffer from being shared with the driver.
              nationalIdCiphertext: new Uint8Array(envelope.ciphertext),
              nationalIdWrappedDek: new Uint8Array(envelope.wrappedDek),
              nationalIdIv: new Uint8Array(envelope.iv),
              nationalIdAuthTag: new Uint8Array(envelope.authTag),
              nationalIdKeyId: envelope.keyId,
              nationalIdUpdatedAt: envelope.updatedAt,
            },
    });

    return count;
  }

  async findOpenPeriod(tx?: Prisma.TransactionClient): Promise<CompetitionPeriodRecord | null> {
    const client = tx ?? this.prisma;
    const row = await client.competitionPeriod.findFirst({
      where: { status: 'OPEN' },
      select: PERIOD_FIELDS,
    });

    return row === null ? null : toPeriod(row);
  }

  async findPeriod(
    id: string,
    tx?: Prisma.TransactionClient,
  ): Promise<CompetitionPeriodRecord | null> {
    const client = tx ?? this.prisma;
    const row = await client.competitionPeriod.findUnique({ where: { id }, select: PERIOD_FIELDS });

    return row === null ? null : toPeriod(row);
  }

  async listPeriods(limit: number): Promise<CompetitionPeriodRecord[]> {
    const rows = await this.prisma.competitionPeriod.findMany({
      select: PERIOD_FIELDS,
      orderBy: [{ startsOn: 'desc' }, { createdAt: 'desc' }],
      take: limit,
    });

    return rows.map(toPeriod);
  }

  async createPeriod(
    input: NewPeriod,
    createdById: string,
    tx?: Prisma.TransactionClient,
  ): Promise<CompetitionPeriodRecord> {
    const client = tx ?? this.prisma;
    const row = await client.competitionPeriod.create({
      data: {
        title: input.title,
        startsOn: new Date(`${input.startsOn}T00:00:00.000Z`),
        endsOn: new Date(`${input.endsOn}T00:00:00.000Z`),
        createdById,
      },
      select: PERIOD_FIELDS,
    });

    return toPeriod(row);
  }

  async closePeriod(
    id: string,
    closedById: string,
    closedAt: Date,
    tx?: Prisma.TransactionClient,
  ): Promise<number> {
    const client = tx ?? this.prisma;
    // The `status: OPEN` filter is what makes this a compare-and-set: a second
    // close of the same period matches no row.
    const { count } = await client.competitionPeriod.updateMany({
      where: { id, status: 'OPEN' },
      data: { status: 'CLOSED', closedAt, closedById },
    });

    return count;
  }

  async findCardForPeriod(
    athleteProfileId: string,
    competitionPeriodId: string,
  ): Promise<MembershipCardRecord | null> {
    const row = await this.prisma.membershipCard.findUnique({
      where: {
        athleteProfileId_competitionPeriodId: { athleteProfileId, competitionPeriodId },
      },
      select: CARD_FIELDS,
    });

    return row === null ? null : toCard(row);
  }

  async findLatestCard(athleteProfileId: string): Promise<CardWithContext | null> {
    const row = await this.prisma.membershipCard.findFirst({
      where: { athleteProfileId },
      select: CARD_WITH_CONTEXT,
      orderBy: { issuedAt: 'desc' },
    });

    return row === null ? null : toCardWithContext(row);
  }

  async findCardById(id: string): Promise<CardWithContext | null> {
    const row = await this.prisma.membershipCard.findUnique({
      where: { id },
      select: CARD_WITH_CONTEXT,
    });

    return row === null ? null : toCardWithContext(row);
  }

  async findCardByCode(code: string): Promise<CardWithContext | null> {
    const row = await this.prisma.membershipCard.findUnique({
      where: { code },
      select: CARD_WITH_CONTEXT,
    });

    return row === null ? null : toCardWithContext(row);
  }

  async listCards(limit: number): Promise<CardWithContext[]> {
    const rows = await this.prisma.membershipCard.findMany({
      select: CARD_WITH_CONTEXT,
      orderBy: { issuedAt: 'desc' },
      take: limit,
    });

    return rows.map(toCardWithContext);
  }

  async createCard(
    input: NewCard,
    tx?: Prisma.TransactionClient,
  ): Promise<MembershipCardRecord> {
    const client = tx ?? this.prisma;
    const [sequence] = await client.$queryRaw<[{ nextval: bigint }]>`
      SELECT nextval('membership_card_serial_seq') AS nextval
    `;

    const number = Number(sequence.nextval);
    const year = new Date().getUTCFullYear().toString().slice(-2);
    const serial = `${CARD_SERIAL_PREFIX}-${year}-${String(number).padStart(6, '0')}`;

    const row = await client.membershipCard.create({
      data: {
        athleteProfileId: input.athleteProfileId,
        competitionPeriodId: input.competitionPeriodId,
        serial,
        code: input.code,
      },
      select: CARD_FIELDS,
    });

    return toCard(row);
  }

  async revokeCard(
    id: string,
    revokedById: string,
    revokedAt: Date,
    reason: string,
    tx?: Prisma.TransactionClient,
  ): Promise<number> {
    const client = tx ?? this.prisma;
    const { count } = await client.membershipCard.updateMany({
      where: { id, status: 'ACTIVE' },
      data: { status: 'REVOKED', revokedAt, revokedById, revokedReason: reason },
    });

    return count;
  }
}