import { ServiceUnavailableException } from '@nestjs/common';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditService } from '../audit/audit.service';
import type { PolicySubject } from '../auth/policy/access-policy';
import { Role } from '../auth/roles';
import type { PrismaService } from '../database/prisma.service';
import type { LiveStreamRepository, LiveStreamState, LiveStreamUpdate } from './live.repository';
import { LIVE_AUDIT_ACTIONS, LiveService } from './live.service';

const ID = 'dQw4w9WgXcQ';
const ACTOR: PolicySubject = { id: '11111111-1111-4111-8111-111111111111', role: Role.ADMIN };
const CONTEXT = { requestId: 'req-1', ip: '203.0.113.9' };

class FakeRepository implements LiveStreamRepository {
  state: LiveStreamState | null = { enabled: false, videoId: null, updatedAt: null };
  updates: LiveStreamUpdate[] = [];
  receivedTx: unknown = 'none';

  read(): Promise<LiveStreamState | null> {
    return Promise.resolve(this.state);
  }

  update(input: LiveStreamUpdate, tx?: unknown): Promise<LiveStreamState> {
    this.updates.push(input);
    this.receivedTx = tx ?? 'none';
    this.state = { ...input, updatedAt: new Date('2026-05-01T10:00:00.000Z') };
    return Promise.resolve(this.state);
  }
}

/** The transaction hands the callback one marker object instead of a client. */
const TX = { marker: 'tx' };

describe('LiveService', () => {
  function build(options: { auditFails?: boolean } = {}) {
    const repository = new FakeRepository();
    const record = options.auditFails
      ? jest.fn().mockRejectedValue(new Error('audit store is down'))
      : jest.fn().mockResolvedValue({});
    const transaction = jest.fn(async (run: (tx: unknown) => Promise<unknown>) => run(TX));
    const warn = jest.fn();
    const service = new LiveService(
      repository,
      { record } as unknown as AuditService,
      { $transaction: transaction } as unknown as PrismaService,
      { warn } as unknown as PinoLogger,
    );

    return { repository, record, transaction, warn, service };
  }

  describe('publicState', () => {
    it('is live only when the switch is on and an id is stored', async () => {
      const x = build();
      x.repository.state = { enabled: true, videoId: ID, updatedAt: null };

      await expect(x.service.publicState()).resolves.toEqual({ live: true, videoId: ID });
    });

    it('is not live when the switch is on but the id is missing', async () => {
      const x = build();
      x.repository.state = { enabled: true, videoId: null, updatedAt: null };

      await expect(x.service.publicState()).resolves.toEqual({ live: false, videoId: null });
    });

    it('is not live when the switch is off, and still reports the stored id', async () => {
      const x = build();
      x.repository.state = { enabled: false, videoId: ID, updatedAt: null };

      await expect(x.service.publicState()).resolves.toEqual({ live: false, videoId: ID });
    });

    it('is not live when the row has not been created yet', async () => {
      const x = build();
      x.repository.state = null;

      await expect(x.service.publicState()).resolves.toEqual({ live: false, videoId: null });
    });
  });

  describe('adminState', () => {
    it('answers the switch off when the row is missing', async () => {
      const x = build();
      x.repository.state = null;

      await expect(x.service.adminState()).resolves.toEqual({
        enabled: false,
        videoId: null,
        updatedAt: null,
      });
    });
  });

  describe('update', () => {
    it('writes the switch and its audit row in one transaction', async () => {
      const x = build();

      await expect(
        x.service.update({ enabled: true, videoId: ID }, ACTOR, CONTEXT),
      ).resolves.toEqual({
        enabled: true,
        videoId: ID,
        updatedAt: new Date('2026-05-01T10:00:00.000Z'),
      });

      expect(x.transaction).toHaveBeenCalledTimes(1);
      // The repository saw the very client the transaction opened.
      expect(x.repository.receivedTx).toBe(TX);
      expect(x.record).toHaveBeenCalledWith(
        {
          action: LIVE_AUDIT_ACTIONS.UPDATED,
          actorId: ACTOR.id,
          actorRole: 'ADMIN',
          targetType: 'live',
          targetId: 'live',
          requestId: 'req-1',
          ip: '203.0.113.9',
          metadata: { enabled: true, hasVideo: true },
        },
        TX,
      );
    });

    it('records that the id was forgotten', async () => {
      const x = build();

      await x.service.update({ enabled: false, videoId: null }, ACTOR, CONTEXT);

      expect(x.record).toHaveBeenCalledWith(
        expect.objectContaining({ metadata: { enabled: false, hasVideo: false } }),
        TX,
      );
    });

    it('answers 503 and warns in one redacted line when the audit cannot be written', async () => {
      const x = build({ auditFails: true });

      await expect(
        x.service.update({ enabled: true, videoId: ID }, ACTOR, CONTEXT),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(x.warn).toHaveBeenCalledWith(
        { requestId: 'req-1', action: LIVE_AUDIT_ACTIONS.UPDATED },
        'live switch audit failed',
      );
      // The throw happens inside the transaction callback, so Prisma rolls back.
      expect(x.transaction).toHaveBeenCalledTimes(1);
    });
  });
});
