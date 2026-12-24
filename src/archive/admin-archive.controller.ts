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
  Query,
  Req,
} from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../auth/guards/auth.guard';
import type { PolicySubject } from '../auth/policy/access-policy';
import { Role } from '../auth/roles';
import { RequireStepUp } from '../auth/totp/step-up.guard';
import { getRequestId } from '../common/middleware/request-id.middleware';
import {
  ArchiveListQueryDto,
  ArchiveParamsDto,
  parseArchiveCreate,
  parseArchiveUpdate,
} from './archive.dto';
import type { ArchiveVideoRow } from './archive.repository';
import { ArchiveService, type ArchivePage } from './archive.service';

/**
 * The archive in the admin panel:
 *
 * - `GET    /admin/archive`              one page, newest event first;
 * - `POST   /admin/archive`              add one video;
 * - `PATCH  /admin/archive/:id`          correct one video;
 * - `DELETE /admin/archive/:id`          remove one video.
 *
 * The guard stack is the staff write stack: the global `AuthGuard` resolves the
 * caller, the global `StaffGateGuard` keeps a session that never proved a second
 * factor out, `@Roles(ADMIN, OWNER)` keeps members and athletes out of every
 * route, and `@RequireStepUp()` covers the three writes. The module applies
 * `noStoreMiddleware`, so no proxy keeps the panel's answer.
 */
@Controller('admin/archive')
export class AdminArchiveController {
  constructor(private readonly archive: ArchiveService) {}

  @Roles(Role.ADMIN, Role.OWNER)
  @Get()
  async list(@Query() query: ArchiveListQueryDto): Promise<ArchivePage> {
    return this.archive.list(query.limit, query.cursor);
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    // zod is the whole gate, so the global pipe skips the untyped body.
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<ArchiveVideoRow> {
    return this.archive.create(
      parseArchiveCreate(body),
      this.actor(request),
      this.context(request),
    );
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Patch(':id')
  async update(
    @Param() params: ArchiveParamsDto,
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<ArchiveVideoRow> {
    return this.archive.update(
      params.id,
      parseArchiveUpdate(body),
      this.actor(request),
      this.context(request),
    );
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param() params: ArchiveParamsDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    await this.archive.delete(params.id, this.actor(request), this.context(request));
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
