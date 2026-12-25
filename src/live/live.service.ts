import { Inject, Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AuditService } from '../audit/audit.service';
import type { PolicySubject } from '../auth/policy/access-policy';
import type { AccessPolicyContext } from '../auth/policy/access-policy.service';
import { PrismaService } from '../database/prisma.service';
import type { LiveUpdateInput } from './live.dto';
import {
  LIVE_STREAM_REPOSITORY,
  type LiveStreamRepository,
  type LiveStreamState,
} from './live.repository';

/** The closed set of audit actions this feature writes. */
export const LIVE_AUDIT_ACTIONS = { UPDATED: 'live.updated' } as const;

/** The audit target of the switch; there is only ever one broadcast. */
const LIVE_TARGET_TYPE = 'live';
const LIVE_TARGET_ID = 'live';

/**
 * What the switch alone says about the public page: whether it is on and with
 * which video. The public answer adds the YouTube channel on top of this
 * (`PublicLiveView` in `public-live.controller.ts`).
 */
export interface PublicLiveSwitch {
  readonly live: boolean;
  readonly videoId: string | null;
}

/**
 * The one broadcast switch (Stage 19).
 *
 * Reading is a single-row read: the store is asked on every request instead of
 * caching, so switching the broadcast off takes effect on the next page view.
 * Writing is one transaction that holds both the switch and its audit row - a
 * switch whose actor was not recorded must not be able to exist, so a failing
 * audit rolls the switch back and answers 503.
 */
@Injectable()
export class LiveService {
  constructor(
    @Inject(LIVE_STREAM_REPOSITORY) private readonly repository: LiveStreamRepository,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
    @Optional() private readonly logger?: PinoLogger,
  ) {}

  /**
   * The public answer. Live needs both facts: the switch is on *and* an id is
   * stored. A half-configured row therefore reads as "not live" rather than as
   * a player with nothing in it.
   */
  async publicState(): Promise<PublicLiveSwitch> {
    const state = await this.repository.read();
    const videoId = state?.videoId ?? null;

    return { live: state?.enabled === true && videoId !== null, videoId };
  }

  /** The panel's answer: the same fact plus when the row last moved. */
  async adminState(): Promise<LiveStreamState> {
    const state = await this.repository.read();

    return state ?? { enabled: false, videoId: null, updatedAt: null };
  }

  /** Switches the broadcast and records who did it, in one transaction. */
  async update(
    input: LiveUpdateInput,
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<LiveStreamState> {
    return this.prisma.$transaction(
      async (tx) => {
        const state = await this.repository.update(input, tx);

        try {
          await this.audit.record(
            {
              action: LIVE_AUDIT_ACTIONS.UPDATED,
              actorId: actor.id,
              actorRole: String(actor.role),
              targetType: LIVE_TARGET_TYPE,
              targetId: LIVE_TARGET_ID,
              requestId: context.requestId,
              ip: context.ip,
              // The id is public by design; the fact that it moved is what an
              // investigation needs, so both are recorded.
              metadata: { enabled: state.enabled, hasVideo: state.videoId !== null },
            },
            tx,
          );
        } catch {
          this.logger?.warn(
            { requestId: context.requestId, action: LIVE_AUDIT_ACTIONS.UPDATED },
            'live switch audit failed',
          );

          throw new ServiceUnavailableException();
        }

        return state;
      },
      { maxWait: 5_000, timeout: 10_000 },
    );
  }
}
