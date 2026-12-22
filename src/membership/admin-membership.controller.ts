import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../auth/guards/auth.guard';
import type { PolicySubject } from '../auth/policy/access-policy';
import { Role } from '../auth/roles';
import { RequireStepUp } from '../auth/totp/step-up.guard';
import { getRequestId } from '../common/middleware/request-id.middleware';
import {
  AdminMembershipService,
  type AdminMembershipView,
  type AdminPeriodView,
} from './admin-membership.service';
import { parseMembershipId, parsePeriodBody, parseRevokeBody } from './membership.dto';

/**
 * The card section of the admin panel.
 *
 *   GET    /admin/membership                    the periods and the issued cards
 *   POST   /admin/membership/periods            opens a competition period
 *   DELETE /admin/membership/periods/:id        closes it (every card stops)
 *   POST   /admin/membership/cards/:id/revoke   revokes one card
 *
 * Every write carries `@Roles(ADMIN, OWNER)` and a fresh second factor, on top
 * of the global staff gate; the read carries the same markers because a page of
 * cards is a page of people. A revocation demands a reason, which lands in the
 * audit row and in the row itself.
 */
@Controller('admin/membership')
export class AdminMembershipController {
  constructor(private readonly membership: AdminMembershipService) {}

  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Get()
  read(): Promise<AdminMembershipView> {
    return this.membership.read();
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Post('periods')
  @HttpCode(HttpStatus.CREATED)
  openPeriod(
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<AdminPeriodView> {
    const input = parsePeriodBody(body);

    return this.membership.openPeriod(input, this.actor(request), this.context(request));
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Delete('periods/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async closePeriod(@Param('id') id: string, @Req() request: AuthenticatedRequest): Promise<void> {
    await this.membership.closePeriod(
      parseMembershipId(id),
      this.actor(request),
      this.context(request),
    );
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Post('cards/:id/revoke')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revokeCard(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    const { reason } = parseRevokeBody(body);

    await this.membership.revokeCard(
      parseMembershipId(id),
      reason,
      this.actor(request),
      this.context(request),
    );
  }

  /** AuthGuard runs first, so a missing principal is a wiring bug, not input. */
  private actor(request: AuthenticatedRequest): PolicySubject {
    const principal = request.auth;

    if (principal === undefined) throw new ForbiddenException();

    return { id: principal.userId, role: principal.role };
  }

  private context(request: AuthenticatedRequest) {
    return { requestId: getRequestId(request), ip: request.ip ?? null };
  }
}
