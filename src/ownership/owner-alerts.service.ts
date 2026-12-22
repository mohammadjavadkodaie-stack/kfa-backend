import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { EMAIL_PROVIDER, type EmailProvider } from '../auth/email/email.provider';
import { PrismaService } from '../database/prisma.service';
import {
  NOTIFICATION_REPOSITORY,
  type NotificationRepository,
} from '../notifications/notification.repository';
import type { OwnerAlertInput, OwnerAction, OwnerAlerts } from './owner-alerts';

/** One owner row, as much as a notice needs: an id, an address, a verified flag. */
interface OwnerRecipient {
  readonly id: string;
  readonly email: string | null;
  readonly emailVerifiedAt: Date | null;
}

/**
 * Tells every owner about a sensitive action performed by somebody else.
 *
 * Two legs, both best effort and both attempted per recipient:
 *
 * - an in-site inbox row (`owner_sensitive_action`) that the panel renders;
 * - one email notice to an address that was already verified.
 *
 * The acting owner is skipped: an account does not need to be told about its own
 * action, and the other owner is exactly who the notice is for. Nothing here
 * carries a target id, a reason or a free-text body, so a notice can never leak
 * data into a mailbox or an inbox.
 */
@Injectable()
export class OwnerAlertsService implements OwnerAlerts {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(NOTIFICATION_REPOSITORY) private readonly notifications: NotificationRepository,
    @Inject(EMAIL_PROVIDER) private readonly email: EmailProvider,
    private readonly logger: PinoLogger,
  ) {}

  async alert(action: OwnerAction, input: OwnerAlertInput): Promise<void> {
    const recipients = await this.loadOwners(input.actorId);

    for (const recipient of recipients) {
      await this.inbox(recipient, action, input.requestId);
      await this.mail(recipient, action, input.requestId);
    }
  }

  /**
   * The reader fails closed and silently: a database problem on the notification
   * side is logged as a count, never as an address, and the action stands.
   */
  private async loadOwners(actorId: string): Promise<readonly OwnerRecipient[]> {
    try {
      return await this.prisma.user.findMany({
        where: { role: 'OWNER', status: 'ACTIVE', id: { not: actorId } },
        select: { id: true, email: true, emailVerifiedAt: true },
        orderBy: { createdAt: 'asc' },
      });
    } catch {
      this.logger.warn({ action: 'owner_alerts.lookup_failed' }, 'owner lookup failed');
      return [];
    }
  }

  private async inbox(
    recipient: OwnerRecipient,
    action: OwnerAction,
    requestId: string,
  ): Promise<void> {
    try {
      await this.notifications.create(recipient.id, 'owner_sensitive_action', { action });
    } catch {
      this.logger.warn(
        { requestId, action: 'owner_alerts.inbox_failed' },
        'owner inbox write failed',
      );
    }
  }

  private async mail(
    recipient: OwnerRecipient,
    action: OwnerAction,
    requestId: string,
  ): Promise<void> {
    if (recipient.email === null || recipient.emailVerifiedAt === null) return;

    try {
      await this.email.sendNotice({ to: recipient.email, kind: 'owner_sensitive_action' });
    } catch {
      this.logger.warn(
        { requestId, ownerAction: action, action: 'owner_alerts.mail_failed' },
        'owner notice mail failed',
      );
    }
  }
}
