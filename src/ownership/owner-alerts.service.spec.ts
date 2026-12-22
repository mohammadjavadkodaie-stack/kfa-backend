import type { PinoLogger } from 'nestjs-pino';
import type { EmailNoticeMessage, EmailProvider } from '../auth/email/email.provider';
import type { PrismaService } from '../database/prisma.service';
import type { NotificationRepository } from '../notifications/notification.repository';
import { OwnerAlertsService } from './owner-alerts.service';

const ACTOR_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_OWNER_ID = '22222222-2222-4222-8222-222222222222';
const UNVERIFIED_OWNER_ID = '33333333-3333-4333-8333-333333333333';
const REQUEST_ID = 'req-1';

interface OwnerRow {
  readonly id: string;
  readonly email: string | null;
  readonly emailVerifiedAt: Date | null;
}

class FakePrisma {
  rows: OwnerRow[] = [
    { id: ACTOR_ID, email: 'actor@kfa.example', emailVerifiedAt: new Date() },
    { id: OTHER_OWNER_ID, email: 'other@kfa.example', emailVerifiedAt: new Date() },
    { id: UNVERIFIED_OWNER_ID, email: 'unverified@kfa.example', emailVerifiedAt: null },
  ];
  failLookup = false;
  lastWhere: unknown = null;

  readonly user = {
    findMany: async ({ where }: { where: unknown }) => {
      this.lastWhere = where;

      if (this.failLookup) throw new Error('database unavailable');

      return this.rows.filter((row) => row.id !== ACTOR_ID);
    },
  };
}

class FakeNotifications implements NotificationRepository {
  readonly created: { userId: string; kind: string; params: Record<string, unknown> }[] = [];
  failWith: Error | null = null;

  async create(userId: string, kind: string, params: Record<string, unknown>): Promise<void> {
    if (this.failWith !== null) throw this.failWith;

    this.created.push({ userId, kind, params });
  }

  listForUser(): Promise<never[]> {
    return Promise.resolve([]);
  }

  countUnread(): Promise<number> {
    return Promise.resolve(0);
  }

  markRead(): Promise<number> {
    return Promise.resolve(0);
  }

  markAllRead(): Promise<number> {
    return Promise.resolve(0);
  }
}

class FakeEmail implements EmailProvider {
  readonly notices: EmailNoticeMessage[] = [];
  failWith: Error | null = null;

  async sendCode(): Promise<void> {}

  async sendNotice(input: EmailNoticeMessage): Promise<void> {
    if (this.failWith !== null) throw this.failWith;

    this.notices.push(input);
  }

  async sendReviewResult(): Promise<void> {}

  async sendBackup(): Promise<void> {}
}

class RecordingLogger {
  readonly warns: { payload: unknown; message: string }[] = [];

  warn(payload: unknown, message: string): void {
    this.warns.push({ payload, message });
  }
}

function build(options: { prisma?: FakePrisma; email?: FakeEmail } = {}) {
  const prisma = options.prisma ?? new FakePrisma();
  const notifications = new FakeNotifications();
  const email = options.email ?? new FakeEmail();
  const logger = new RecordingLogger();
  const service = new OwnerAlertsService(
    prisma as unknown as PrismaService,
    notifications as unknown as NotificationRepository,
    email,
    logger as unknown as PinoLogger,
  );

  return { service, prisma, notifications, email, logger };
}

describe('OwnerAlertsService', () => {
  it('tells every other owner, in the inbox and by mail', async () => {
    const { service, prisma, notifications, email } = build();

    await service.alert('admin_granted', { actorId: ACTOR_ID, requestId: REQUEST_ID });

    // The acting account is excluded in the query itself, not after the read.
    expect(prisma.lastWhere).toEqual({
      role: 'OWNER',
      status: 'ACTIVE',
      id: { not: ACTOR_ID },
    });

    expect(notifications.created).toEqual([
      {
        userId: OTHER_OWNER_ID,
        kind: 'owner_sensitive_action',
        params: { action: 'admin_granted' },
      },
      {
        userId: UNVERIFIED_OWNER_ID,
        kind: 'owner_sensitive_action',
        params: { action: 'admin_granted' },
      },
    ]);

    // Only a verified address is mailed; the notice names the action, never the
    // account that was touched.
    expect(email.notices).toEqual([{ to: 'other@kfa.example', kind: 'owner_sensitive_action' }]);
  });

  it('keeps the action going when the inbox write fails', async () => {
    const { service, notifications, email, logger } = build();
    notifications.failWith = new Error('notification table unavailable');

    await expect(
      service.alert('admin_revoked', { actorId: ACTOR_ID, requestId: REQUEST_ID }),
    ).resolves.toBeUndefined();

    expect(email.notices).toHaveLength(1);
    // One warning per recipient, and never an address in it.
    expect([...new Set(logger.warns.map((call) => call.message))]).toEqual([
      'owner inbox write failed',
    ]);
  });

  it('keeps the action going when the mail transport fails', async () => {
    const { service, email, logger } = build();
    email.failWith = new Error('mail provider down');

    await expect(
      service.alert('billing_price_changed', { actorId: ACTOR_ID, requestId: REQUEST_ID }),
    ).resolves.toBeUndefined();

    expect([...new Set(logger.warns.map((call) => call.message))]).toEqual([
      'owner notice mail failed',
    ]);
    // No address, no target id: a delivery failure is logged as a class only.
    expect(JSON.stringify(logger.warns)).not.toContain('@');
  });

  it('answers quietly when the owner lookup itself fails', async () => {
    const prisma = new FakePrisma();
    prisma.failLookup = true;
    const { service, notifications, email, logger } = build({ prisma });

    await expect(
      service.alert('totp_reset', { actorId: ACTOR_ID, requestId: REQUEST_ID }),
    ).resolves.toBeUndefined();

    expect(notifications.created).toHaveLength(0);
    expect(email.notices).toHaveLength(0);
    expect(logger.warns.map((call) => call.message)).toEqual(['owner lookup failed']);
  });
});
