import { Body, Controller, ForbiddenException, Get, Put, Req } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../auth/guards/auth.guard';
import type { PolicySubject } from '../auth/policy/access-policy';
import { Role } from '../auth/roles';
import { RequireStepUp } from '../auth/totp/step-up.guard';
import { getRequestId } from '../common/middleware/request-id.middleware';
import { parseLiveUpdate } from './live.dto';
import type { LiveStreamState } from './live.repository';
import { LiveService } from './live.service';

/**
 * The broadcast switch in the admin panel:
 *
 * - `GET  /admin/live` reads the current state;
 * - `PUT  /admin/live` sets it.
 *
 * The guard stack is the staff write stack: the global `AuthGuard` resolves the
 * caller, the global `StaffGateGuard` keeps a session that never proved a second
 * factor out, `@Roles(ADMIN, OWNER)` keeps members and athletes out of both
 * routes, and `@RequireStepUp()` covers the write. The module applies
 * `noStoreMiddleware`, so no proxy or browser keeps the panel's answer.
 *
 * The read stays out of step-up on purpose: it is a public fact (the same state
 * the public page shows) and an admin checking it before a broadcast should not
 * have to answer a code.
 */
@Controller('admin/live')
export class AdminLiveController {
  constructor(private readonly live: LiveService) {}

  @Roles(Role.ADMIN, Role.OWNER)
  @Get()
  async read(): Promise<LiveStreamState> {
    return this.live.adminState();
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Put()
  async update(
    // zod is the whole gate, so the global pipe skips the untyped body.
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<LiveStreamState> {
    const input = parseLiveUpdate(body);

    return this.live.update(input, this.actor(request), this.context(request));
  }

  /** AuthGuard runs first, so a missing principal is a wiring bug, not input. */
  private actor(request: AuthenticatedRequest): PolicySubject {
    const principal = request.auth;

    if (principal === undefined) throw new ForbiddenException();

    return { id: principal.userId, role: principal.role };
  }

  /** Request facts an audit row may carry; the service hashes the IP. */
  private context(request: AuthenticatedRequest) {
    return { requestId: getRequestId(request), ip: request.ip ?? null };
  }
}
