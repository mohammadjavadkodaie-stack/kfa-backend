import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditService } from '../audit/audit.service';
import { Role } from '../auth/roles';
import type { AuthenticatedRequest } from '../auth/guards/auth.guard';
import type { OwnerAction, OwnerAlerts } from './owner-alerts';
import { OwnerSiteLockController, parseReason } from './site-lock.controller';

const REQUEST_ID = 'req-1';
const OWNER_ID = '11111111-1111-4111-8111-111111111111';

class FakeSiteLock {
  locked = false;
  readonly calls: boolean[] = [];

  async state() {
    return {
      locked: this.locked,
      lockedAt: this.locked ? new Date('2026-12-04T10:00:00.000Z') : null,
    };
  }

  async setLocked(locked: boolean) {
    this.calls.push(locked);
    this.locked = locked;

    return this.state();
  }
}

class FakeAudit {
  readonly rows: Record<string, unknown>[] = [];

  async record(input: Record<string, unknown>): Promise<void> {
    this.rows.push(input);
  }
}

class FakeAlerts implements OwnerAlerts {
  readonly actions: OwnerAction[] = [];

  async alert(action: OwnerAction): Promise<void> {
    this.actions.push(action);
  }
}

class RecordingLogger {
  readonly warns: unknown[] = [];

  warn(payload: unknown): void {
    this.warns.push(payload);
  }
}

function build() {
  const siteLock = new FakeSiteLock();
  const audit = new FakeAudit();
  const alerts = new FakeAlerts();
  const logger = new RecordingLogger();
  const controller = new OwnerSiteLockController(
    siteLock as never,
    audit as unknown as AuditService,
    alerts,
    logger as unknown as PinoLogger,
  );

  return { controller, siteLock, audit, alerts, logger };
}

const request = (role = Role.OWNER): AuthenticatedRequest =>
  ({ id: REQUEST_ID, auth: { userId: OWNER_ID, role } }) as unknown as AuthenticatedRequest;

describe('owner site lock', () => {
  it('reports the current state', async () => {
    const { controller } = build();

    await expect(controller.state()).resolves.toEqual({ locked: false, lockedAt: null });
  });

  it('needs a reason to lock and writes the trail and the notice', async () => {
    const { controller, audit, alerts } = build();

    await expect(controller.lock(request(), {})).rejects.toBeInstanceOf(BadRequestException);
    expect(audit.rows).toHaveLength(0);

    const view = await controller.lock(request(), { reason: 'provider outage' });

    expect(view.locked).toBe(true);
    expect(audit.rows[0]).toMatchObject({
      action: 'site.locked',
      actorId: OWNER_ID,
      metadata: { locked: true, reason: 'provider outage' },
    });
    expect(alerts.actions).toEqual(['site_lock_changed']);
  });

  it('unlocks without a reason and records it as its own action', async () => {
    const { controller, audit } = build();
    await controller.lock(request(), { reason: 'provider outage' });

    const view = await controller.unlock(request(), undefined);

    expect(view.locked).toBe(false);
    expect(audit.rows[1]).toMatchObject({ action: 'site.unlocked', metadata: { locked: false } });
  });

  it('refuses a caller without a principal', async () => {
    const { controller } = build();

    await expect(
      controller.lock({ id: REQUEST_ID } as AuthenticatedRequest, { reason: 'test reason' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('parseReason', () => {
  it('accepts a short plain sentence and trims it', () => {
    expect(parseReason({ reason: '  maintenance window  ' }, true)).toBe('maintenance window');
  });

  it('refuses markup, control characters and an empty lock reason', () => {
    expect(() => parseReason({ reason: '<b>down</b>' }, true)).toThrow(BadRequestException);
    expect(() => parseReason({ reason: 'a\nb' }, true)).toThrow(BadRequestException);
    expect(() => parseReason({ reason: 'x'.repeat(201) }, true)).toThrow(BadRequestException);
    expect(() => parseReason({}, true)).toThrow(BadRequestException);
    expect(() => parseReason({ reason: 42 }, true)).toThrow(BadRequestException);
  });

  it('lets an unlock carry nothing', () => {
    expect(parseReason(undefined, false)).toBeNull();
    expect(parseReason({}, false)).toBeNull();
  });
});
