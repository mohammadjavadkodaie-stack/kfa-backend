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
  Query,
  Req,
} from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../auth/guards/auth.guard';
import type { PolicySubject } from '../auth/policy/access-policy';
import { Role } from '../auth/roles';
import { RequireStepUp } from '../auth/totp/step-up.guard';
import { getRequestId } from '../common/middleware/request-id.middleware';
import { NewsListQueryDto, NewsParamsDto, parseNewsCreate, parseNewsUpdate } from './news.dto';
import { parseNewsImageBody } from './news-image.dto';
import type { NewsItemRow } from './news.repository';
import { NewsService, type NewsPage } from './news.service';

/**
 * The news page in the admin panel:
 *
 * - `GET    /admin/news`             one page, newest publishing day first;
 * - `POST   /admin/news`             add one item;
 * - `GET    /admin/news/:id`         read one item;
 * - `PATCH  /admin/news/:id`         correct one item;
 * - `DELETE /admin/news/:id`         remove one item;
 * - `PUT    /admin/news/:id/image`   replace the picture (raw body);
 * - `DELETE /admin/news/:id/image`   drop the picture.
 *
 * The guard stack is the staff write stack: `@Roles(ADMIN, OWNER)` on every
 * route and `@RequireStepUp()` on every write. The module applies
 * `noStoreMiddleware`, so no proxy keeps the panel's answer.
 */
@Controller('admin/news')
export class AdminNewsController {
  constructor(private readonly news: NewsService) {}

  @Roles(Role.ADMIN, Role.OWNER)
  @Get()
  async list(@Query() query: NewsListQueryDto): Promise<NewsPage> {
    return this.news.list(query.limit, query.cursor);
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @Get(':id')
  async get(@Param() params: NewsParamsDto): Promise<NewsItemRow> {
    return this.news.get(params.id);
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    // zod is the whole gate, so the global pipe skips the untyped body.
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<NewsItemRow> {
    return this.news.create(parseNewsCreate(body), this.actor(request), this.context(request));
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Patch(':id')
  async update(
    @Param() params: NewsParamsDto,
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<NewsItemRow> {
    return this.news.update(
      params.id,
      parseNewsUpdate(body),
      this.actor(request),
      this.context(request),
    );
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param() params: NewsParamsDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    await this.news.delete(params.id, this.actor(request), this.context(request));
  }

  /** Replaces the picture; the image arrives as the raw request body. */
  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Put(':id/image')
  async replaceImage(
    @Param() params: NewsParamsDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<NewsItemRow> {
    return this.news.replaceImage(
      params.id,
      parseNewsImageBody(request),
      this.actor(request),
      this.context(request),
    );
  }

  /** Drops the picture; an item without one keeps its card. */
  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Delete(':id/image')
  async clearImage(
    @Param() params: NewsParamsDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<NewsItemRow> {
    return this.news.clearImage(params.id, this.actor(request), this.context(request));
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
