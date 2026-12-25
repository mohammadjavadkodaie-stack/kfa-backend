import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../auth/guards/auth.guard';
import type { PolicySubject } from '../auth/policy/access-policy';
import { Role } from '../auth/roles';
import { RequireStepUp } from '../auth/totp/step-up.guard';
import { getRequestId } from '../common/middleware/request-id.middleware';
import { parseYoutubeChannel } from './youtube.dto';
import { YoutubeService, type AdminYoutubeState, type YoutubeSyncResult } from './youtube.service';

/**
 * The official YouTube channel in the admin panel:
 *
 * - `GET  /admin/youtube`       the connection and its sync stamp;
 * - `PUT  /admin/youtube`       connect a channel (handle or link);
 * - `POST /admin/youtube/sync`  bring the channel's new uploads into the archive.
 *
 * The guard stack is the staff write stack: the global `AuthGuard` resolves the
 * caller, the global `StaffGateGuard` keeps a session that never proved a second
 * factor out, `@Roles(ADMIN, OWNER)` keeps members and athletes out of every
 * route, and `@RequireStepUp()` covers the two writes - both of them change what
 * the public site shows. The read stays out of step-up on purpose, like the
 * broadcast switch's read. The module applies `noStoreMiddleware`, so no proxy
 * keeps the panel's answer.
 */
@Controller('admin/youtube')
export class AdminYoutubeController {
  constructor(private readonly youtube: YoutubeService) {}

  @Roles(Role.ADMIN, Role.OWNER)
  @Get()
  async read(): Promise<AdminYoutubeState> {
    return this.youtube.adminState();
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Put()
  async update(
    // zod is the whole gate, so the global pipe skips the untyped body.
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<AdminYoutubeState> {
    return this.youtube.setChannel(
      parseYoutubeChannel(body),
      this.actor(request),
      this.context(request),
    );
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Post('sync')
  @HttpCode(HttpStatus.OK)
  async sync(@Req() request: AuthenticatedRequest): Promise<YoutubeSyncResult> {
    return this.youtube.syncNow(this.actor(request), this.context(request));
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
