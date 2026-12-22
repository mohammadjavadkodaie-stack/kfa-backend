import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import type { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { CLOCK, type Clock } from '../athlete/profile/athlete-age';
import type { PolicySubject } from '../auth/policy/access-policy';
import type { AccessPolicyContext } from '../auth/policy/access-policy.service';
import { PrismaService } from '../database/prisma.service';
import { cardValidity, isValidCard, utcDay, type CardValidity } from './card-validity';
import {
  ADMIN_CARD_LIST_LIMIT,
  ADMIN_PERIOD_LIST_LIMIT,
} from './membership.constants';
import type { PeriodInput } from './membership.dto';
import type {
  CardWithContext,
  CompetitionPeriodRecord,
  MembershipRepository,
} from './membership.repository';
import { MEMBERSHIP_REPOSITORY } from './membership.repository';

/** The closed set of audit actions the panel writes. */
export const ADMIN_MEMBERSHIP_AUDIT_ACTIONS = {
  PERIOD_OPENED: 'membership.period.opened',
  PERIOD_CLOSED: 'membership.period.closed',
  CARD_REVOKED: 'membership.card.revoked',
} as const;

const PERIOD_TARGET_TYPE = 'competition_period';
const CARD_TARGET_TYPE = 'membership_card';

export interface AdminPeriodView {
  readonly id: string;
  readonly title: string;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly status: 'OPEN' | 'CLOSED';
  readonly createdAt: string;
  readonly closedAt: string | null;
  /** True for the one period a new card can be issued for right now. */
  readonly issuing: boolean;
}

export interface AdminCardView {
  readonly id: string;
  readonly serial: string;
  readonly holderName: string;
  readonly athleteProfileId: string;
  readonly periodTitle: string;
  readonly issuedAt: string;
  readonly status: 'ACTIVE' | 'REVOKED';
  readonly validity: CardValidity;
  readonly valid: boolean;
  readonly revokedAt: string | null;
  readonly revokedReason: string | null;
}

export interface AdminMembershipView {
  readonly today: string;
  readonly periods: AdminPeriodView[];
  readonly cards: AdminCardView[];
}

/**
 * The panel's side of the membership card: opening and closing a competition
 * period, watching the cards that were issued, and revoking one.
 *
 * Opening and closing are compare-and-set operations, not read-then-write: the
 * database has one partial unique index for "at most one OPEN period" and the
 * close only matches a row that is still OPEN. A second click therefore cannot
 * open a second period or close one twice, whatever the panel sends.
 */
@Injectable()
export class AdminMembershipService {
  constructor(
    @Inject(MEMBERSHIP_REPOSITORY) private readonly repository: MembershipRepository,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Optional() private readonly logger?: PinoLogger,
  ) {}

  async read(): Promise<AdminMembershipView> {
    const [periods, cards] = await Promise.all([
      this.repository.listPeriods(ADMIN_PERIOD_LIST_LIMIT),
      this.repository.listCards(ADMIN_CARD_LIST_LIMIT),
    ]);
    const today = utcDay(this.clock());
    const openId = periods.find((period) => period.status === 'OPEN')?.id ?? null;

    return {
      today,
      periods: periods.map((period) => toPeriodView(period, openId)),
      cards: cards.map((card) => toCardView(card, today)),
    };
  }

  /** Opens one period. A second OPEN period is refused by the unique index. */
  async openPeriod(
    input: PeriodInput,
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<AdminPeriodView> {
    try {
      const period = await this.transaction(async (tx) => {
        const created = await this.repository.createPeriod(input, actor.id, tx);

        await this.record(
          ADMIN_MEMBERSHIP_AUDIT_ACTIONS.PERIOD_OPENED,
          PERIOD_TARGET_TYPE,
          created.id,
          { startsOn: created.startsOn, endsOn: created.endsOn },
          actor,
          context,
          tx,
        );

        return created;
      });

      return toPeriodView(period, period.id);
    } catch (error: unknown) {
      if (isUniqueViolation(error)) throw new ConflictException();

      throw error;
    }
  }

  /** Closes the open period; every card issued for it stops being valid. */
  async closePeriod(
    id: string,
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<void> {
    const period = await this.repository.findPeriod(id);

    if (period === null) throw new NotFoundException();

    await this.transaction(async (tx) => {
      const closed = await this.repository.closePeriod(id, actor.id, this.clock(), tx);

      if (closed !== 1) throw new ConflictException();

      await this.record(
        ADMIN_MEMBERSHIP_AUDIT_ACTIONS.PERIOD_CLOSED,
        PERIOD_TARGET_TYPE,
        id,
        { startsOn: period.startsOn, endsOn: period.endsOn },
        actor,
        context,
        tx,
      );
    });
  }

  /** Revokes one card. The reason is kept in the row and in the audit entry. */
  async revokeCard(
    id: string,
    reason: string,
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<void> {
    const card = await this.repository.findCardById(id);

    if (card === null) throw new NotFoundException();

    await this.transaction(async (tx) => {
      const revoked = await this.repository.revokeCard(id, actor.id, this.clock(), reason, tx);

      if (revoked !== 1) throw new ConflictException();

      await this.record(
        ADMIN_MEMBERSHIP_AUDIT_ACTIONS.CARD_REVOKED,
        CARD_TARGET_TYPE,
        id,
        { serial: card.serial, periodId: card.competitionPeriodId },
        actor,
        context,
        tx,
      );
    });
  }

  private transaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(run, { maxWait: 5_000, timeout: 10_000 });
  }

  /** Fail closed: no audit row, no change. */
  private async record(
    action: string,
    targetType: string,
    targetId: string,
    metadata: Record<string, unknown>,
    actor: PolicySubject,
    context: AccessPolicyContext,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    try {
      await this.audit.record(
        {
          action,
          actorId: actor.id,
          actorRole: String(actor.role),
          targetType,
          targetId,
          requestId: context.requestId,
          ip: context.ip,
          metadata,
        },
        tx,
      );
    } catch {
      this.logger?.warn({ requestId: context.requestId, action }, 'membership audit failed');

      throw new ServiceUnavailableException();
    }
  }
}

function toPeriodView(period: CompetitionPeriodRecord, openId: string | null): AdminPeriodView {
  return {
    id: period.id,
    title: period.title,
    startsOn: period.startsOn,
    endsOn: period.endsOn,
    status: period.status,
    createdAt: period.createdAt.toISOString(),
    closedAt: period.closedAt?.toISOString() ?? null,
    issuing: period.status === 'OPEN' && period.id === openId,
  };
}

function toCardView(card: CardWithContext, today: string): AdminCardView {
  const validity = cardValidity(
    {
      cardStatus: card.status,
      periodStatus: card.period.status,
      startsOn: card.period.startsOn,
      endsOn: card.period.endsOn,
    },
    today,
  );

  return {
    id: card.id,
    serial: card.serial,
    holderName: `${card.holder.legalFirstName} ${card.holder.legalLastName}`,
    athleteProfileId: card.holder.profileId,
    periodTitle: card.period.title,
    issuedAt: card.issuedAt.toISOString(),
    status: card.status,
    validity,
    valid: isValidCard(validity),
    revokedAt: card.revokedAt?.toISOString() ?? null,
    revokedReason: card.revokedReason,
  };
}

function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;

  const code = (error as { code?: unknown }).code;

  return code === 'P2002' || code === '23505';
}