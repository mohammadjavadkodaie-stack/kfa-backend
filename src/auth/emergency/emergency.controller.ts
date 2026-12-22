import {
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Optional,
  Post,
  UseGuards,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { Public } from '../../common/decorators/public.decorator';
import { SiteLockService } from '../../site-lock/site-lock.service';
import type { SiteLockState } from '../../site-lock/site-lock.repository';
import { EmergencyGuard } from './emergency.guard';

/** What the emergency surface reports: the switch and when it was last set. */
export interface EmergencySiteState {
  readonly locked: boolean;
  readonly lockedAt: string | null;
}

function toState(state: SiteLockState): EmergencySiteState {
  return {
    locked: state.locked,
    lockedAt: state.lockedAt === null ? null : state.lockedAt.toISOString(),
  };
}

/**
 * The dedicated surface an emergency token opens (Stage 12.4a), extended with
 * the global site lock (Stage 12.4b).
 *
 * The class is `@Public()` on purpose: that is what tells the default-deny
 * global guards to step aside, and `EmergencyGuard` then takes over. Every
 * response carries `Cache-Control: no-store` so no shared cache ever keeps a
 * break-glass answer.
 *
 * The lock is deliberately reachable from here and nowhere else: these three
 * routes are the only way to move it, and the middleware lets `/emergency/*`
 * through while a lock is on precisely so it can be lifted.
 */
@Controller('emergency')
@Public()
@UseGuards(EmergencyGuard)
export class EmergencyController {
  constructor(
    private readonly siteLock: SiteLockService,
    // Optional only so a unit test can build the controller without a logger.
    @Optional() private readonly logger?: PinoLogger,
  ) {}

  /**
   * Liveness probe for the break-glass path: reachable only with a valid
   * emergency token, and it hands back nothing else.
   */
  @Get('ping')
  @Header('Cache-Control', 'no-store')
  ping(): { ok: true } {
    return { ok: true };
  }

  /** The current lock and when it was last set. No token, no code, no actor. */
  @Get('site')
  @Header('Cache-Control', 'no-store')
  async site(): Promise<EmergencySiteState> {
    return toState(await this.siteLock.state());
  }

  /** Turns the site lock on. Idempotent: locking an already locked site answers the state. */
  @Post('site/lock')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async lock(): Promise<EmergencySiteState> {
    return this.change(true);
  }

  /** Turns the site lock off. Idempotent in the same way. */
  @Post('site/unlock')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async unlock(): Promise<EmergencySiteState> {
    return this.change(false);
  }

  private async change(locked: boolean): Promise<EmergencySiteState> {
    const state = await this.siteLock.setLocked(locked);

    // The only trace a break-glass state change leaves: the new value. Never the
    // token, never a code, never an address - and nothing is written to the
    // database or the audit log, which are exactly what may be unavailable.
    this.logger?.info({ locked: state.locked }, 'emergency_site_lock_changed');

    return toState(state);
  }
}
