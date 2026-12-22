import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import type {
  AthleteProfileInput,
  AthleteProfileRecord,
  AthleteProfileRepository,
  ReviewDecision,
  ReviewQueueQuery,
} from './athlete-profile.repository';

/** Columns the repository reads back; the row id and the user relation stay inside. */
const RECORD_FIELDS = {
  userId: true,
  legalFirstName: true,
  legalLastName: true,
  dateOfBirth: true,
  gender: true,
  nationality: true,
  countryOfResidence: true,
  city: true,
  clubName: true,
  coachName: true,
  coachPhone: true,
  weightKg: true,
  heightCm: true,
  belt: true,
  weightClass: true,
  bio: true,
  instagramHandle: true,
  wins: true,
  losses: true,
  createdAt: true,
  updatedAt: true,
  reviewStatus: true,
  submittedAt: true,
  reviewedAt: true,
  reviewedById: true,
  rejectionReason: true,
} as const;

type ProfileRow = Prisma.AthleteProfileGetPayload<{ select: typeof RECORD_FIELDS }>;

/** DATE column: anchor the day at UTC midnight so no server timezone shifts it. */
function toStoredDate(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00.000Z`);
}

/** The user id never moves once the row exists, so the update branch must not carry it. */
function toColumns(data: AthleteProfileInput) {
  return {
    legalFirstName: data.legalFirstName,
    legalLastName: data.legalLastName,
    dateOfBirth: toStoredDate(data.dateOfBirth),
    gender: data.gender,
    nationality: data.nationality,
    countryOfResidence: data.countryOfResidence,
    city: data.city,
    clubName: data.clubName ?? null,
    coachName: data.coachName ?? null,
    coachPhone: data.coachPhone ?? null,
    weightKg: data.weightKg ?? null,
    heightCm: data.heightCm ?? null,
    belt: data.belt ?? null,
    weightClass: data.weightClass ?? null,
    bio: data.bio ?? null,
    instagramHandle: data.instagramHandle ?? null,
    wins: data.wins ?? 0,
    losses: data.losses ?? 0,
  };
}

function toRecord(row: ProfileRow): AthleteProfileRecord {
  // Stored at midnight UTC, so the first ten characters are exactly the day.
  return {
    ...row,
    dateOfBirth: row.dateOfBirth.toISOString().slice(0, 10),
    // The column is a plain VARCHAR; the vocabulary is enforced by the CHECK
    // constraint and the DTO, so this narrowing is the type of the same fact.
    weightClass: row.weightClass as AthleteProfileRecord['weightClass'],
  };
}

@Injectable()
export class PrismaAthleteProfileRepository implements AthleteProfileRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findByUserId(userId: string): Promise<AthleteProfileRecord | null> {
    const row = await this.prisma.athleteProfile.findUnique({
      where: { userId },
      select: RECORD_FIELDS,
    });

    return row === null ? null : toRecord(row);
  }

  async listForReview({
    status,
    limit,
    cursor,
  }: ReviewQueueQuery): Promise<AthleteProfileRecord[]> {
    const rows = await this.prisma.athleteProfile.findMany({
      where: { reviewStatus: status },
      // `submittedAt` alone is not a key: the unique id completes the order, so a
      // cursor page resumes at exactly the row it was handed.
      orderBy: [{ submittedAt: 'asc' }, { userId: 'asc' }],
      take: limit + 1,
      ...(cursor === undefined ? {} : { cursor: { userId: cursor }, skip: 1 }),
      select: RECORD_FIELDS,
    });

    return rows.map(toRecord);
  }

  /** Same statement as `submitForReview`: the predicate is the gate, the count is the answer. */
  async applyReviewDecision(
    userId: string,
    decision: ReviewDecision,
    tx?: Prisma.TransactionClient,
  ): Promise<number> {
    const client: Prisma.TransactionClient = tx ?? this.prisma;

    const result = await client.athleteProfile.updateMany({
      where: { userId, reviewStatus: 'PENDING' },
      data: {
        reviewStatus: decision.status,
        reviewedAt: decision.reviewedAt,
        reviewedById: decision.reviewedById,
        rejectionReason: decision.rejectionReason,
      },
    });

    return result.count;
  }

  /** One statement: the unique `user_id` resolves insert versus replace atomically. */
  async submitForReview(
    userId: string,
    submittedAt: Date,
    tx?: Prisma.TransactionClient,
  ): Promise<number> {
    const client: Prisma.TransactionClient = tx ?? this.prisma;

    const result = await client.athleteProfile.updateMany({
      where: { userId, reviewStatus: { in: ['DRAFT', 'REJECTED'] } },
      data: { reviewStatus: 'PENDING', submittedAt, rejectionReason: null },
    });

    return result.count;
  }

  async upsertForUser(
    userId: string,
    data: AthleteProfileInput,
    tx?: Prisma.TransactionClient,
  ): Promise<AthleteProfileRecord> {
    // The caller's transaction when there is one; the statement is atomic either
    // way, but only the shared client lets it roll back with the audit row.
    const client: Prisma.TransactionClient = tx ?? this.prisma;
    const row = await client.athleteProfile.upsert({
      where: { userId },
      create: { userId, ...toColumns(data) },
      update: toColumns(data),
      select: RECORD_FIELDS,
    });

    return toRecord(row);
  }
}
