import type { Prisma } from '@prisma/client';
import type { NationalIdEnvelope } from './national-id';

/**
 * Persistence boundary of the membership card.
 *
 * The service above it decides *whether* something may happen; this seam only
 * decides how it is stored, so every query that touches the card, the period or
 * the national-id envelope lives here and nowhere else.
 */

export const MEMBERSHIP_REPOSITORY = Symbol('MEMBERSHIP_REPOSITORY');

export type ReviewStatus = 'DRAFT' | 'PENDING' | 'APPROVED' | 'REJECTED';
export type PeriodStatus = 'OPEN' | 'CLOSED';
export type CardStatus = 'ACTIVE' | 'REVOKED';

/** The caller's own profile as the card rules see it. */
export interface AthleteIdentity {
  readonly profileId: string;
  readonly legalFirstName: string;
  readonly legalLastName: string;
  readonly reviewStatus: ReviewStatus;
  /** `null` until the athlete saved a number; the value is always encrypted. */
  readonly nationalId: NationalIdEnvelope | null;
  readonly nationalIdUpdatedAt: Date | null;
}

/** A competition period, with its two calendar days as `YYYY-MM-DD`. */
export interface CompetitionPeriodRecord {
  readonly id: string;
  readonly title: string;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly status: PeriodStatus;
  readonly createdAt: Date;
  readonly closedAt: Date | null;
}

export interface MembershipCardRecord {
  readonly id: string;
  readonly athleteProfileId: string;
  readonly competitionPeriodId: string;
  readonly serial: string;
  readonly code: string;
  readonly status: CardStatus;
  readonly issuedAt: Date;
  readonly revokedAt: Date | null;
  readonly revokedReason: string | null;
}

/** The card holder, as much of the profile as a card or a panel row shows. */
export interface CardHolder {
  readonly profileId: string;
  readonly legalFirstName: string;
  readonly legalLastName: string;
}

/** One card with the period it belongs to and the person holding it. */
export interface CardWithContext extends MembershipCardRecord {
  readonly period: CompetitionPeriodRecord;
  readonly holder: CardHolder;
}

export interface NewPeriod {
  readonly title: string;
  readonly startsOn: string;
  readonly endsOn: string;
}

export interface NewCard {
  readonly athleteProfileId: string;
  readonly competitionPeriodId: string;
  readonly code: string;
}

export interface MembershipRepository {
  /** The profile of one account, or `null` when it has not been started. */
  findIdentityByUserId(userId: string): Promise<AthleteIdentity | null>;

  /** Writes or clears the national-id envelope; `null` removes the number. */
  saveNationalId(
    athleteProfileId: string,
    envelope: (NationalIdEnvelope & { readonly updatedAt: Date }) | null,
    tx?: Prisma.TransactionClient,
  ): Promise<number>;

  /** The one OPEN period, or `null` when the panel has not opened one. */
  findOpenPeriod(tx?: Prisma.TransactionClient): Promise<CompetitionPeriodRecord | null>;

  findPeriod(id: string, tx?: Prisma.TransactionClient): Promise<CompetitionPeriodRecord | null>;

  listPeriods(limit: number): Promise<CompetitionPeriodRecord[]>;

  createPeriod(
    input: NewPeriod,
    createdById: string,
    tx?: Prisma.TransactionClient,
  ): Promise<CompetitionPeriodRecord>;

  /** Stamps one OPEN period closed; 0 means it was already closed or missing. */
  closePeriod(
    id: string,
    closedById: string,
    closedAt: Date,
    tx?: Prisma.TransactionClient,
  ): Promise<number>;

  findCardForPeriod(
    athleteProfileId: string,
    competitionPeriodId: string,
  ): Promise<MembershipCardRecord | null>;

  /** The newest card of one profile, whatever period it belongs to. */
  findLatestCard(athleteProfileId: string): Promise<CardWithContext | null>;

  findCardById(id: string): Promise<CardWithContext | null>;

  /** The card behind a verification code, with its period and holder. */
  findCardByCode(code: string): Promise<CardWithContext | null>;

  /** Newest cards first, for the panel. */
  listCards(limit: number): Promise<CardWithContext[]>;

  /** Issues one card; the serial comes from the database sequence. */
  createCard(input: NewCard, tx?: Prisma.TransactionClient): Promise<MembershipCardRecord>;

  /** Stamps one ACTIVE card revoked; 0 means it was already revoked or missing. */
  revokeCard(
    id: string,
    revokedById: string,
    revokedAt: Date,
    reason: string,
    tx?: Prisma.TransactionClient,
  ): Promise<number>;
}
