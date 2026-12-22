import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { PrismaService } from '../database/prisma.service';
import {
  NOTIFICATION_REPOSITORY,
  type NotificationRepository,
} from '../notifications/notification.repository';

/**
 * The two things support chat tells somebody about, both best effort:
 *
 * - a new thread is announced to every staff account, so the first message is
 *   not waiting silently for somebody to open the panel;
 * - a staff answer is announced to the caller whose thread it is.
 *
 * A notice carries no subject, no sentence and no id: the row names a closed
 * kind and the page decides what to say, exactly like every other inbox row. A
 * delivery problem is logged and never fails the conversation that was already
 * written.
 */

export interface SupportNotices {
  threadOpened(actorId: string, requestId: string): Promise<void>;
  repliedToCaller(userId: string, requestId: string): Promise<void>;
}

export const SUPPORT_NOTICES = Symbol('SUPPORT_NOTICES');

@Injectable()
export class SupportNoticeService implements SupportNotices {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(NOTIFICATION_REPOSITORY) private readonly notifications: NotificationRepository,
    private readonly logger: PinoLogger,
  ) {}

  async threadOpened(actorId: string, requestId: string): Promise<void> {
    for (const role of ['ADMIN', 'OWNER'] as const) {
      for (const recipient of await this.staffOf(role, actorId)) {
        try {
          await this.notifications.create(recipient, 'support_thread_opened', {});
        } catch {
          this.logger.warn(
            { requestId, action: 'support.notice_failed' },
            'support notice not written',
          );
        }
      }
    }
  }

  async repliedToCaller(userId: string, requestId: string): Promise<void> {
    try {
      await this.notifications.create(userId, 'support_reply', {});
    } catch {
      this.logger.warn(
        { requestId, action: 'support.notice_failed' },
        'support notice not written',
      );
    }
  }

  /** Fail soft: a directory that cannot be read means nobody is told. */
  private async staffOf(role: 'ADMIN' | 'OWNER', actorId: string): Promise<readonly string[]> {
    try {
      const rows = await this.prisma.user.findMany({
        where: { role, status: 'ACTIVE', id: { not: actorId } },
        select: { id: true },
      });

      return rows.map((row) => row.id);
    } catch {
      this.logger.warn({ action: 'support.notice_lookup_failed' }, 'staff lookup failed');

      return [];
    }
  }
}
