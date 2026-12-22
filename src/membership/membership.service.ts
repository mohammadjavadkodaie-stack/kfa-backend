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
import type { PolicySubject } from '../auth/policy/access-policy';
import type { AccessPolicyContext } from '../auth/policy/access-policy.service';
import { ENV } from '../config/config.module';
import type { Env } from '../config/env';
import { PrismaService } from '../database/prisma.service';
import {
  MEMBERSHIP_NO_PERIOD_CODE,
  MEMBERSHIP_NOT_READY_CODE,
} from '../common/errors/error-response';
import { CLOCK, type Clock } from '../athlete/profile/athlete-age';
import { ProfilePhotoViewService } from '../athlete/photos/profile-photo-view.service';
import { cardValidity, isValidCard, utcDay, type CardValidity } from './card-validity';
import { buildCardPdf, type CardPhoto } from './card/card-pdf';
import {
  CARD_CODE_ALPHABET,
  CARD_CODE_ATTEMPTS,
  CARD_CODE_GROUP_SIZE,
  CARD_CODE_LENGTH,
} from './membership.constants';
import type {
  CardWithContext,
  CompetitionPeriodRecord,
  MembershipCardRecord,
  MembershipRepository,
  ReviewStatus,
} from './membership.repository';
import { MEMBERSHIP_REPOSITORY } from './membership.repository';
import { NationalIdCipher } from './national-id';
import { randomBytes } from 'node:crypto';

/** The closed set of audit actions this feature writes. */
export const MEMBERSHIP_AUDIT_ACTIONS = {
  NATIONAL_ID_SET: 'membership.national_id.set',
  CARD_ISSUED: 'membership.card.issued',
  CARD_DOWNLOADED: 'membership.card.downloaded',
} as const;

const AUDIT_TARGET_TYPE = 'membership_card';

/** Why a card cannot be issued yet; the page turns each one into a sentence. */
export type MembershipBlockedReason = 'not_approved' | 'no_period' | 'no_national_id';

export interface MembershipPeriodView {
  readonly id: string;
  readonly title: string;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly status: 'OPEN' | 'CLOSED';
}

export interface MembershipCardView {
  readonly id: string;
  readonly serial: string;
  /** The public verification code, printed on the card and typed on the page. */
  readonly code: string;
  readonly issuedAt: string;
  readonly status: 'ACTIVE' | 'REVOKED';
  readonly validity: CardValidity;
  readonly valid: boolean;
  /** Relative path of the verification page; the client adds its own origin. */
  readonly verifyPath: string;
}

/** What the member's own page renders. */
export interface MembershipView {
  readonly holderName: string;
  /** The number as stored, for the member's own eyes only. */
  readonly nationalId: string | null;
  readonly nationalIdSet: boolean;
  readonly reviewStatus: ReviewStatus;
  readonly period: MembershipPeriodView | null;
  readonly card: MembershipCardView | null;
  readonly canIssue: boolean;
  readonly blockedReason: MembershipBlockedReason | null;
  /** True when the card on screen can be downloaded as a PDF right now. */
  readonly canDownload: boolean;
  /** The day the API judged the card on, so the page never guesses. */
  readonly today: string;
}

/** What a stranger holding the card learns by scanning it. */
export interface CardVerificationView {
  readonly valid: boolean;
  readonly status: CardValidity;
  readonly serial: string;
  readonly holderName: string;
  readonly period: MembershipPeriodView;
  readonly issuedAt: string;
  /** The public profile the "full resume" button opens. */
  readonly athleteProfileId: string;
}

/** A code the panel may not reuse, generated from the OS random source. */
export function generateCardCode(): string {
  const bytes = randomBytes(CARD_CODE_LENGTH);
  const chars = Array.from(bytes, (byte) => CARD_CODE_ALPHABET[byte % CARD_CODE_ALPHABET.length]);

  const groups: string[] = [];
  for (let index = 0; index < chars.length; index += CARD_CODE_GROUP_SIZE) {
    groups.push(chars.slice(index, index + CARD_CODE_GROUP_SIZE).join(''));
  }

  return groups.join('-');
}

/**
 * True for the database's own unique-violation, whatever Prisma wrapped it in.
 * The card code and the (profile, period) pair are the only unique keys the
 * insert can hit, and both mean "try again" or "already issued".
 */
function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;

  const code = (error as { code?: unknown }).code;

  return code === 'P2002' || code === '23505';
}

/** The two names as one line, the way the card prints them. */
function holderNameOf(first: string, last: string): string {
  return `${first} ${last}`;
}

function toPeriodView(period: CompetitionPeriodRecord): MembershipPeriodView {
  return {
    id: period.id,
    title: period.title,
    startsOn: period.startsOn,
    endsOn: period.endsOn,
    status: period.status,
  };
}

/**
 * The athlete's own card: reading it, storing the number it prints, issuing it
 * and handing out the PDF.
 *
 * The rules live here and nowhere else:
 *
 * - only an APPROVED resume gets a card, because a card says the federation
 *   checked who the holder is;
 * - a card needs the national-id number, because the card prints it;
 * - a card is issued for the one OPEN competition period, and it is valid only
 *   while that period is open and today is inside it.
 */
@Injectable()
export class MembershipService {
  constructor(
    @Inject(MEMBERSHIP_REPOSITORY) private readonly repository: MembershipRepository,
    private readonly cipher: NationalIdCipher,
    private readonly photos: ProfilePhotoViewService,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
    @Optional() private readonly logger?: PinoLogger,
  ) {}

  /** Everything the member's page shows, in one read. */
  async readOwn(actor: PolicySubject): Promise<MembershipView> {
    const identity = await this.identity(actor);
    const open = await this.repository.findOpenPeriod();
    const holder = {
      profileId: identity.profileId,
      legalFirstName: identity.legalFirstName,
      legalLastName: identity.legalLastName,
    };

    const own =
      open === null ? null : await this.repository.findCardForPeriod(identity.profileId, open.id);
    /**
     * A member whose period just closed still sees the card they hold, with the
     * reason it is not valid any more - which is why the fallback carries its own
     * period instead of the open one.
     */
    const shown: CardWithContext | null =
      own !== null && open !== null
        ? { ...own, period: open, holder }
        : own === null
          ? await this.repository.findLatestCard(identity.profileId)
          : null;
    const period = shown === null ? open : shown.period;

    const nationalId = await this.decryptNationalId(identity);
    const today = utcDay(this.clock());
    const card = shown === null ? null : this.toCardView(shown, today);

    return {
      holderName: holderNameOf(identity.legalFirstName, identity.legalLastName),
      nationalId,
      nationalIdSet: nationalId !== null,
      reviewStatus: identity.reviewStatus,
      period: period === null ? null : toPeriodView(period),
      card,
      canIssue: card === null && this.blockedReasonOf(identity, open, nationalId, today) === null,
      blockedReason: card === null ? this.blockedReasonOf(identity, open, nationalId, today) : null,
      canDownload: card !== null && open !== null && shown?.competitionPeriodId === open.id,
      today,
    };
  }

  /**
   * Stores the number the card prints. The digits are encrypted before they
   * leave this method, and the audit row records only that the value changed.
   */
  async saveNationalId(
    actor: PolicySubject,
    nationalId: string,
    context: AccessPolicyContext,
  ): Promise<{ readonly nationalId: string }> {
    const identity = await this.identity(actor);
    const envelope = await this.cipher.encrypt(nationalId, identity.profileId);

    await this.transaction(async (tx) => {
      const changed = await this.repository.saveNationalId(
        identity.profileId,
        { ...envelope, updatedAt: this.clock() },
        tx,
      );

      if (changed !== 1) throw new NotFoundException();

      await this.record(
        MEMBERSHIP_AUDIT_ACTIONS.NATIONAL_ID_SET,
        actor,
        identity.profileId,
        // Never the number itself, not even a masked part of it.
        { replaced: identity.nationalId !== null },
        context,
        tx,
      );
    });

    return { nationalId };
  }

  /** Issues the card of the open period, once. */
  async issue(actor: PolicySubject, context: AccessPolicyContext): Promise<MembershipView> {
    const identity = await this.identity(actor);
    const open = await this.repository.findOpenPeriod();
    const today = utcDay(this.clock());
    // The number is what the card prints, so it has to exist before the card does.
    const nationalId = await this.decryptNationalId(identity);

    const blocked = this.blockedReasonOf(identity, open, nationalId, today);
    if (blocked !== null || open === null) throw this.refusal(blocked);

    const existing = await this.repository.findCardForPeriod(identity.profileId, open.id);
    if (existing !== null) return this.readOwn(actor);

    await this.createCardWithUniqueCode(identity.profileId, open, actor, context);

    return this.readOwn(actor);
  }

  /**
   * The printable PDF of the current card.
   *
   * Only the card of the OPEN period is worth printing: its QR has to land on a
   * page that says "valid", and a card of a closed period cannot.
   */
  async document(
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<{ readonly bytes: Buffer; readonly filename: string }> {
    const identity = await this.identity(actor);
    const open = await this.repository.findOpenPeriod();

    if (open === null) throw new NotFoundException();

    const card = await this.repository.findCardForPeriod(identity.profileId, open.id);
    if (card === null) throw new NotFoundException();

    const nationalId = await this.decryptNationalId(identity);
    if (nationalId === null) throw new ConflictException({ code: MEMBERSHIP_NOT_READY_CODE });

    const photo = await this.loadPhoto(identity.profileId);

    let bytes: Buffer;
    try {
      bytes = await buildCardPdf({
        holderName: holderNameOf(identity.legalFirstName, identity.legalLastName),
        nationalId,
        serial: card.serial,
        code: card.code,
        periodTitle: open.title,
        startsOn: open.startsOn,
        endsOn: open.endsOn,
        issuedOn: utcDay(card.issuedAt),
        verifyUrl: this.verifyUrl(card.code),
        photo,
      });
    } catch {
      this.logger?.warn(
        { requestId: context.requestId, action: MEMBERSHIP_AUDIT_ACTIONS.CARD_DOWNLOADED },
        'membership card rendering failed',
      );
      throw new ServiceUnavailableException();
    }

    await this.record(
      MEMBERSHIP_AUDIT_ACTIONS.CARD_DOWNLOADED,
      actor,
      card.id,
      { serial: card.serial },
      context,
      null,
    );

    return { bytes, filename: `KFA-card-${card.serial}.pdf` };
  }

  /**
   * What the verification page shows. An unknown code is the same generic 404 as
   * a revoked one, so the route cannot be used to enumerate cards.
   */
  async verify(rawCode: string): Promise<CardVerificationView> {
    const card = await this.repository.findCardByCode(rawCode);

    if (card === null) throw new NotFoundException();

    const validity = this.validityOf(card, utcDay(this.clock()));

    return {
      valid: isValidCard(validity),
      status: validity,
      serial: card.serial,
      holderName: holderNameOf(card.holder.legalFirstName, card.holder.legalLastName),
      period: toPeriodView(card.period),
      issuedAt: card.issuedAt.toISOString(),
      athleteProfileId: card.holder.profileId,
    };
  }

  /** The absolute address a QR opens; the site decides its own origin. */
  verifyUrl(code: string): string {
    return `${this.env.PUBLIC_SITE_URL.replace(/\/+$/u, '')}/v/${code}`;
  }

  private toCardView(card: CardWithContext, today: string): MembershipCardView {
    const validity = this.validityOf(card, today);

    return {
      id: card.id,
      serial: card.serial,
      code: card.code,
      issuedAt: card.issuedAt.toISOString(),
      status: card.status,
      validity,
      valid: isValidCard(validity),
      verifyPath: `/v/${card.code}`,
    };
  }

  private validityOf(
    card: MembershipCardRecord & { period: CompetitionPeriodRecord },
    today: string,
  ): CardValidity {
    return cardValidity(
      {
        cardStatus: card.status,
        periodStatus: card.period.status,
        startsOn: card.period.startsOn,
        endsOn: card.period.endsOn,
      },
      today,
    );
  }

  /**
   * Why no card may be issued right now, in the order a member should fix it:
   * the resume first, then the number, then the calendar.
   */
  private blockedReasonOf(
    identity: { readonly reviewStatus: ReviewStatus; readonly nationalId: unknown },
    open: CompetitionPeriodRecord | null,
    nationalId: string | null,
    today: string,
  ): MembershipBlockedReason | null {
    if (identity.reviewStatus !== 'APPROVED') return 'not_approved';
    if (nationalId === null) return 'no_national_id';
    // An open period that has already ended issues nothing: the card would be
    // born expired.
    if (open === null || today > open.endsOn) return 'no_period';

    return null;
  }

  /** A refusal the page can explain; the code is the one the client maps. */
  private refusal(blocked: MembershipBlockedReason | null): Error {
    return blocked === 'no_period' || blocked === null
      ? new ConflictException({ code: MEMBERSHIP_NO_PERIOD_CODE })
      : new ConflictException({ code: MEMBERSHIP_NOT_READY_CODE });
  }

  /**
   * Issues one card, regenerating the code if the database already knows it. A
   * collision is astronomically unlikely (12 base-32 characters), but the unique
   * index is the authority, not the odds.
   */
  private async createCardWithUniqueCode(
    athleteProfileId: string,
    period: CompetitionPeriodRecord,
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<void> {
    for (let attempt = 0; attempt < CARD_CODE_ATTEMPTS; attempt += 1) {
      try {
        await this.transaction(async (tx) => {
          const card = await this.repository.createCard(
            {
              athleteProfileId,
              competitionPeriodId: period.id,
              code: generateCardCode(),
            },
            tx,
          );

          await this.record(
            MEMBERSHIP_AUDIT_ACTIONS.CARD_ISSUED,
            actor,
            card.id,
            { serial: card.serial, periodId: period.id },
            context,
            tx,
          );
        });

        return;
      } catch (error: unknown) {
        if (!isUniqueViolation(error) || attempt === CARD_CODE_ATTEMPTS - 1) throw error;
      }
    }
  }

  /** The newest approved photo, or `null` when there is none to print. */
  private async loadPhoto(athleteProfileId: string): Promise<CardPhoto | null> {
    try {
      const page = await this.photos.listApproved(athleteProfileId, { limit: 1 });
      const newest = page.photos[0];

      if (newest === undefined) return null;

      const bytes = await this.photos.readApproved(newest.id);

      return { bytes: bytes.bytes, contentType: bytes.contentType };
    } catch {
      // A card without a portrait is still a card; the page prints a placeholder.
      this.logger?.warn({ stage: 'photo' }, 'membership card photo unavailable');

      return null;
    }
  }

  /** The caller's own profile; without one there is nothing to put on a card. */
  private async identity(actor: PolicySubject) {
    const identity = await this.repository.findIdentityByUserId(actor.id);

    if (identity === null) throw new NotFoundException();

    return identity;
  }

  /**
   * The stored number, or `null`. A broken envelope is a fault of the row, not
   * user input: it is logged without any part of the value and answered 503.
   */
  private async decryptNationalId(identity: {
    readonly profileId: string;
    readonly nationalId: {
      ciphertext: Buffer;
      wrappedDek: Buffer;
      iv: Buffer;
      authTag: Buffer;
      keyId: string;
    } | null;
  }): Promise<string | null> {
    if (identity.nationalId === null) return null;

    try {
      return await this.cipher.decrypt(identity.nationalId, identity.profileId);
    } catch {
      this.logger?.warn({ stage: 'national-id' }, 'membership national id unreadable');

      throw new ServiceUnavailableException();
    }
  }

  /**
   * One transaction per action, so the row and its audit entry are written
   * together or not at all.
   */
  private transaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(run, { maxWait: 5_000, timeout: 10_000 });
  }

  /** Fail closed: an action nobody can account for is not performed. */
  private async record(
    action: string,
    actor: PolicySubject,
    targetId: string,
    metadata: Record<string, unknown>,
    context: AccessPolicyContext,
    tx: Prisma.TransactionClient | null,
  ): Promise<void> {
    try {
      await this.audit.record(
        {
          action,
          actorId: actor.id,
          actorRole: String(actor.role),
          targetType: AUDIT_TARGET_TYPE,
          targetId,
          requestId: context.requestId,
          ip: context.ip,
          metadata,
        },
        tx ?? undefined,
      );
    } catch {
      this.logger?.warn({ requestId: context.requestId, action }, 'membership audit failed');

      throw new ServiceUnavailableException();
    }
  }
}
