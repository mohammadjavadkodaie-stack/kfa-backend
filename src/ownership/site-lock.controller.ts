import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { Roles } from '../auth/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../auth/guards/auth.guard';
import type { PolicySubject } from '../auth/policy/access-policy';
import { Role } from '../auth/roles';
import { RequireStepUp } from '../auth/totp/step-up.guard';
import { getRequestId } from '../common/middleware/request-id.middleware';
import { SiteLockService } from '../site-lock/site-lock.service';
import { OWNER_ALERTS, type OwnerAlerts } from './owner-alerts';
import { Inject } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';

/** What the owners' control reports: the switch and when it was last set. */
export interface OwnerSiteLockView {
  readonly locked: boolean;
  readonly lockedAt: string | null;
}

/**
 * The site switch, for an owner account (stage 15).
 *
 * Until now the global lock could only be moved with the two break-glass codes
 * (`/emergency/*`), which is the right path when the database or the session
 * store are gone. An owner who still has a working session can now do the same
 * thing here, and the difference is accountability: the owner route needs a staff
 * role, a fresh second factor, writes `site.locked` / `site.unlocked` to the
 * append-only chain and tells the other owner. That is also why the emergency
 * seat exists: whichever owner is reachable can stop the site without asking the
 * other one for anything.
 */
@Controller('admin/site-lock')
export class OwnerSiteLockController {
  constructor(
    private readonly siteLock: SiteLockService,
    private readonly audit: AuditService,
    @Inject(OWNER_ALERTS) private readonly owners: OwnerAlerts,
    private readonly logger: PinoLogger,
  ) {}

  /** The current state. Read-only, owners only, never cached. */
  @Roles(Role.OWNER)
  @Get()
  async state(): Promise<OwnerSiteLockView> {
    return toView(await this.siteLock.state());
  }

  /** Locks the whole site. Idempotent: locking a locked site answers the state. */
  @Roles(Role.OWNER)
  @RequireStepUp()
  @Post('lock')
  @HttpCode(HttpStatus.OK)
  async lock(
    @Req() request: AuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<OwnerSiteLockView> {
    return this.change(true, this.actor(request), body, getRequestId(request));
  }

  /** Unlocks it. Idempotent in the same way. */
  @Roles(Role.OWNER)
  @RequireStepUp()
  @Post('unlock')
  @HttpCode(HttpStatus.OK)
  async unlock(
    @Req() request: AuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<OwnerSiteLockView> {
    return this.change(false, this.actor(request), body, getRequestId(request));
  }

  /**
   * The body carries a one-sentence reason so the trail says *why* the site went
   * dark. It is optional for an unlock and required for a lock; plain text only,
   * trimmed, length-capped, no angle brackets.
   */
  private async change(
    locked: boolean,
    actor: PolicySubject,
    body: unknown,
    requestId: string,
  ): Promise<OwnerSiteLockView> {
    const reason = parseReason(body, locked);
    const state = await this.siteLock.setLocked(locked);

    try {
      await this.audit.record({
        action: locked ? 'site.locked' : 'site.unlocked',
        actorId: actor.id,
        actorRole: actor.role,
        requestId,
        targetType: 'site',
        targetId: 'lock',
        metadata: { locked, ...(reason === null ? {} : { reason }) },
      });
    } catch {
      // The switch is already thrown; a trail that cannot be written must not
      // silently turn the site back on, so the failure is only logged.
      this.logger.warn({ requestId, action: 'site.lock.audit_failed' }, 'site lock audit failed');
    }

    try {
      await this.owners.alert('site_lock_changed', { actorId: actor.id, requestId });
    } catch {
      this.logger.warn({ requestId, action: 'site.lock.alert_failed' }, 'owner alert failed');
    }

    return toView(state);
  }

  private actor(request: AuthenticatedRequest): PolicySubject {
    const principal = request.auth;

    if (principal === undefined) throw new ForbiddenException();

    return { id: principal.userId, role: principal.role };
  }
}

function toView(state: { locked: boolean; lockedAt: Date | null }): OwnerSiteLockView {
  return {
    locked: state.locked,
    lockedAt: state.lockedAt === null ? null : state.lockedAt.toISOString(),
  };
}

const MAX_REASON = 200;
const REASON_PATTERN = /^[^<>\u0000-\u001f]{3,200}$/u;

/**
 * A lock without a reason is refused: the trail has to explain a site that went
 * dark. An unlock may omit it. Anything that is not a short plain sentence is the
 * same generic 400.
 */
export function parseReason(body: unknown, locked: boolean): string | null {
  if (body === null || body === undefined) {
    if (locked) throw new BadRequestException();

    return null;
  }

  if (typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException();

  const reason = (body as { reason?: unknown }).reason;

  if (reason === undefined) {
    if (locked) throw new BadRequestException();

    return null;
  }

  if (typeof reason !== 'string') throw new BadRequestException();

  const trimmed = reason.trim();

  if (trimmed.length > MAX_REASON || !REASON_PATTERN.test(trimmed)) throw new BadRequestException();

  return trimmed;
}
