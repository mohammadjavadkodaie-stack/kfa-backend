import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { Prisma } from '@prisma/client';
import { PinoLogger } from 'nestjs-pino';
import { AuditService } from '../audit/audit.service';
import { SubscriptionStatusService } from '../billing/subscription-status.service';
import type { PolicySubject } from '../auth/policy/access-policy';
import type { AccessPolicyContext } from '../auth/policy/access-policy.service';
import { PROFILE_NOT_READY_CODE, PROFILE_WRONG_STATE_CODE } from '../common/errors/error-response';
import { ResourceOwnershipService } from '../auth/policy/resource-ownership.service';
import { PrismaService } from '../database/prisma.service';
import { CLOCK, isMinor, type Clock } from './profile/athlete-age';
import {
  ATHLETE_PROFILE_REPOSITORY,
  type AthleteProfileInput,
  type AthleteProfileRecord,
  type AthleteProfileRepository,
  type Gender,
  type ReviewStatus,
  type WeightClass,
} from './profile/athlete-profile.repository';
import { AthleteProfileDto } from './dto/athlete-profile.dto';

/** The closed set of audit actions this module writes. */
export const ATHLETE_AUDIT_ACTIONS = {
  PROFILE_CREATE: 'athlete.profile.create',
  PROFILE_UPDATE: 'athlete.profile.update',
  PROFILE_SUBMITTED: 'ATHLETE_PROFILE_SUBMITTED',
} as const;

export type AthleteAuditAction = (typeof ATHLETE_AUDIT_ACTIONS)[keyof typeof ATHLETE_AUDIT_ACTIONS];

const AUDIT_TARGET_TYPE = 'athlete_profile';

/** Everything a caller may edit. Audit metadata names fields from this list only. */
const EDITABLE_FIELDS = [
  'legalFirstName',
  'legalLastName',
  'dateOfBirth',
  'gender',
  'nationality',
  'countryOfResidence',
  'city',
  'clubName',
  'coachName',
  'coachPhone',
  'weightKg',
  'heightCm',
  'belt',
  'weightClass',
  'bio',
  'instagramHandle',
  'wins',
  'losses',
] as const;

/** What the API returns: the profile plus the derived flag, and nothing internal. */
export interface AthleteProfileView {
  readonly legalFirstName: string;
  readonly legalLastName: string;
  readonly dateOfBirth: string;
  readonly gender: Gender;
  readonly nationality: string;
  readonly countryOfResidence: string;
  readonly city: string;
  readonly clubName: string | null;
  /// The teacher a minor named, so the wizard can open on what was saved.
  readonly coachName: string | null;
  readonly coachPhone: string | null;
  readonly weightKg: number | null;
  readonly heightCm: number | null;
  /** Stage 22: the public resume facts the athlete keeps up to date. */
  readonly belt: string | null;
  readonly weightClass: WeightClass | null;
  readonly bio: string | null;
  readonly instagramHandle: string | null;
  readonly wins: number;
  readonly losses: number;
  readonly isMinor: boolean;
  readonly updatedAt: string;
  readonly reviewStatus: ReviewStatus;
  readonly submittedAt: string | null;
  readonly rejectionReason?: string;
  /**
   * True only while a submitted resume waits for a decision and the account
   * holds no active subscription. Only the own-profile read carries it; the
   * client renders the message, it never decides the rule.
   */
  readonly subscriptionRequired?: boolean;
}

/** `undefined` from the input layer would otherwise read as "changed" against NULL. */
function valueOf(input: Partial<AthleteProfileInput>, field: (typeof EDITABLE_FIELDS)[number]) {
  // The two counters are stored as zero, so "not sent" compares as zero too and
  // a profile that never mentioned a fight record is not logged as changed.
  if ((field === 'wins' || field === 'losses') && input[field] === undefined) return 0;

  return input[field] ?? null;
}

/**
 * Field names only, never values: the audit row must not become a copy of the
 * profile. On the first save there is nothing to compare with, so every
 * editable name counts as new.
 */
export function changedFields(
  previous: AthleteProfileRecord | null,
  input: AthleteProfileInput,
): string[] {
  if (previous === null) return [...EDITABLE_FIELDS];

  return EDITABLE_FIELDS.filter((field) => valueOf(previous, field) !== valueOf(input, field));
}

/**
 * The frontend's red message is built from this one rule: a resume that is
 * waiting for a decision and an account with nothing paid.
 */
export function subscriptionRequiredFor(reviewStatus: ReviewStatus, active: boolean): boolean {
  return reviewStatus === 'PENDING' && !active;
}

/**
 * The caller's own profile. No method takes a user id: the owner always comes
 * from the verified principal, so there is no id a request could point
 * somewhere else.
 */
@Injectable()
export class AthleteService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ATHLETE_PROFILE_REPOSITORY) private readonly profiles: AthleteProfileRepository,
    private readonly ownership: ResourceOwnershipService,
    private readonly audit: AuditService,
    private readonly logger: PinoLogger,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly subscriptions: SubscriptionStatusService,
  ) {}

  async readProfile(
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<AthleteProfileView> {
    const record = await this.loadOwn(actor, context);

    // A caller without a profile is told nothing more than that.
    if (record === null) throw new NotFoundException();

    // The one fact the client turns into the red message; the rule stays here.
    const required = subscriptionRequiredFor(
      record.reviewStatus,
      await this.subscriptions.isActive(actor.id),
    );

    return { ...this.toView(record), subscriptionRequired: required };
  }

  async saveProfile(
    actor: PolicySubject,
    input: AthleteProfileInput,
    context: AccessPolicyContext,
  ): Promise<AthleteProfileView> {
    const previous = await this.loadOwn(actor, context);

    if (previous !== null && ['PENDING', 'APPROVED'].includes(previous.reviewStatus)) {
      throw new ConflictException({ code: 'profile_edit_locked' });
    }

    // One transaction for the row and its trail: the upsert goes first so the
    // chain lock is held for the shortest possible time, and the audit row joins
    // the same client. If the trail cannot be written, nothing is written at all.
    const record = await this.prisma.$transaction(
      async (tx) => {
        const saved = await this.profiles.upsertForUser(actor.id, input, tx);

        await this.record(
          previous === null
            ? ATHLETE_AUDIT_ACTIONS.PROFILE_CREATE
            : ATHLETE_AUDIT_ACTIONS.PROFILE_UPDATE,
          actor,
          changedFields(previous, input),
          context,
          tx,
        );

        return saved;
      },
      { maxWait: 5_000, timeout: 10_000 },
    );

    return this.toView(record);
  }

  async submitForReview(
    actor: PolicySubject,
    input: AthleteProfileInput,
    context: AccessPolicyContext,
  ): Promise<{ reviewStatus: 'PENDING'; submittedAt: string }> {
    const current = await this.loadOwn(actor, context);

    if (current === null) throw new ConflictException({ code: PROFILE_NOT_READY_CODE });
    if (!['DRAFT', 'REJECTED'].includes(current.reviewStatus)) {
      throw new ConflictException({ code: PROFILE_WRONG_STATE_CODE });
    }

    const candidate = plainToInstance(AthleteProfileDto, input);
    if ((await validate(candidate)).length > 0) {
      throw new ConflictException({ code: PROFILE_NOT_READY_CODE });
    }

    const documents = await this.prisma.identityDocument.count({
      where: { ownerUserId: actor.id, status: 'ACTIVE' },
    });
    if (documents === 0) throw new ConflictException({ code: PROFILE_NOT_READY_CODE });

    // Stage 20: below the adult age the teacher's letter and the teacher's
    // contact details are part of the application, not an option. The rule is
    // applied here, on the server, so a hand-made request cannot skip it, and it
    // is only applied at submission - a draft of a minor may be saved without
    // the letter, so nothing typed so far is lost.
    if (isMinor(input.dateOfBirth, this.clock())) {
      const coachName = input.coachName?.trim() ?? '';
      const coachPhone = input.coachPhone?.trim() ?? '';

      if (coachName === '' || coachPhone === '') {
        throw new ConflictException({ code: PROFILE_NOT_READY_CODE });
      }

      const letters = await this.prisma.identityDocument.count({
        where: { ownerUserId: actor.id, kind: 'COACH_LETTER', status: 'ACTIVE' },
      });

      if (letters === 0) throw new ConflictException({ code: PROFILE_NOT_READY_CODE });
    }

    const submittedAt = new Date();
    const changed = await this.prisma.$transaction(async (tx) => {
      const count = await this.profiles.submitForReview(actor.id, submittedAt, tx);
      if (count !== 1) throw new ConflictException({ code: PROFILE_WRONG_STATE_CODE });

      await this.record(ATHLETE_AUDIT_ACTIONS.PROFILE_SUBMITTED, actor, [], context, tx);
      return count;
    });

    if (changed !== 1) throw new ConflictException({ code: PROFILE_WRONG_STATE_CODE });
    return { reviewStatus: 'PENDING', submittedAt: submittedAt.toISOString() };
  }

  /**
   * The lookup is keyed by the caller, so a foreign row can only come back from
   * a bug or a future admin path; either way the ownership check - not a local
   * id comparison - is what answers, so the refusal is audited like any other.
   */
  private async loadOwn(
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<AthleteProfileRecord | null> {
    const record = await this.profiles.findByUserId(actor.id);

    if (record === null) return null;

    await this.ownership.assertOwnsResource(actor, record.userId, context);

    return record;
  }

  /**
   * Fail closed, like the admin endpoints: the row is written in the same
   * transaction, so a trail that cannot be written rolls the row back and the
   * request fails rather than report a change nobody can account for.
   */
  private async record(
    action: AthleteAuditAction,
    actor: PolicySubject,
    fields: readonly string[],
    context: AccessPolicyContext,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    try {
      await this.audit.record(
        {
          action,
          actorId: actor.id,
          actorRole: String(actor.role),
          targetType: AUDIT_TARGET_TYPE,
          // The caller's own id, never anybody else's.
          targetId: actor.id,
          requestId: context.requestId,
          ip: context.ip,
          metadata: { fields },
        },
        tx,
      );
    } catch {
      this.logger.warn({ requestId: context.requestId, action }, 'athlete audit failed');

      throw new ServiceUnavailableException();
    }
  }

  private toView(record: AthleteProfileRecord): AthleteProfileView {
    return {
      legalFirstName: record.legalFirstName,
      legalLastName: record.legalLastName,
      dateOfBirth: record.dateOfBirth,
      gender: record.gender,
      nationality: record.nationality,
      countryOfResidence: record.countryOfResidence,
      city: record.city,
      clubName: record.clubName,
      coachName: record.coachName,
      coachPhone: record.coachPhone,
      weightKg: record.weightKg,
      heightCm: record.heightCm,
      belt: record.belt,
      weightClass: record.weightClass,
      bio: record.bio,
      instagramHandle: record.instagramHandle,
      wins: record.wins,
      losses: record.losses,
      isMinor: isMinor(record.dateOfBirth, this.clock()),
      updatedAt: record.updatedAt.toISOString(),
      reviewStatus: record.reviewStatus,
      submittedAt: record.submittedAt?.toISOString() ?? null,
      ...(record.reviewStatus === 'REJECTED' && record.rejectionReason !== null
        ? { rejectionReason: record.rejectionReason }
        : {}),
    };
  }
}
