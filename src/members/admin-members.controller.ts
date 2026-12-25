import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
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
import { MemberParamsDto, parseMemberCreate, parseMemberUpdate } from './member.dto';
import { parseMemberPhotoBody } from './member-photo.dto';
import type { KfaMemberRow } from './member.repository';
import { MembersService } from './members.service';

/**
 * The board members page in the admin panel:
 *
 * - `GET    /admin/members`             the whole board in its printed order;
 * - `POST   /admin/members`             add one member;
 * - `GET    /admin/members/:id`         read one member;
 * - `PATCH  /admin/members/:id`         correct one member;
 * - `DELETE /admin/members/:id`         remove one member;
 * - `PUT    /admin/members/:id/photo`   replace the portrait (raw body);
 * - `DELETE /admin/members/:id/photo`   drop the portrait.
 *
 * The guard stack is the staff write stack: `@Roles(ADMIN, OWNER)` on every
 * route and `@RequireStepUp()` on every write. The module applies
 * `noStoreMiddleware`, so no proxy keeps the panel's answer.
 */
@Controller('admin/members')
export class AdminMembersController {
  constructor(private readonly members: MembersService) {}

  @Roles(Role.ADMIN, Role.OWNER)
  @Get()
  async list(): Promise<{ items: KfaMemberRow[] }> {
    return { items: await this.members.list() };
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @Get(':id')
  async get(@Param() params: MemberParamsDto): Promise<KfaMemberRow> {
    return this.members.get(params.id);
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    // zod is the whole gate, so the global pipe skips the untyped body.
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<KfaMemberRow> {
    return this.members.create(parseMemberCreate(body), this.actor(request), this.context(request));
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Patch(':id')
  async update(
    @Param() params: MemberParamsDto,
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<KfaMemberRow> {
    return this.members.update(
      params.id,
      parseMemberUpdate(body),
      this.actor(request),
      this.context(request),
    );
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param() params: MemberParamsDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    await this.members.delete(params.id, this.actor(request), this.context(request));
  }

  /** Replaces the portrait; the picture arrives as the raw request body. */
  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Put(':id/photo')
  async replacePhoto(
    @Param() params: MemberParamsDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<KfaMemberRow> {
    return this.members.replacePhoto(
      params.id,
      parseMemberPhotoBody(request),
      this.actor(request),
      this.context(request),
    );
  }

  /** Drops the portrait; a member without one keeps their card. */
  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Delete(':id/photo')
  async clearPhoto(
    @Param() params: MemberParamsDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<KfaMemberRow> {
    return this.members.clearPhoto(params.id, this.actor(request), this.context(request));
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
