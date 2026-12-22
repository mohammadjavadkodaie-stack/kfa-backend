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
import type { AccessPolicyContext } from '../auth/policy/access-policy.service';
import { Role } from '../auth/roles';
import { RequireStepUp } from '../auth/totp/step-up.guard';
import { getRequestId } from '../common/middleware/request-id.middleware';
import {
  parseHeroImageBody,
  parseHeroSlideCreate,
  parseHeroSlideId,
  parseHeroSlideOrder,
  parseHeroSlideUpdate,
} from './hero.dto';
import { HeroService, type HeroSlideView } from './hero.service';

/**
 * The slides of the home page hero in the admin panel:
 *
 * - `GET    /admin/hero/slides`              every slide, hidden ones included;
 * - `POST   /admin/hero/slides`              add one at the end;
 * - `PATCH  /admin/hero/slides/:slideId`     edit one;
 * - `PUT    /admin/hero/slides/order`        write the complete order;
 * - `PUT    /admin/hero/slides/:slideId/image`   replace the picture (raw body);
 * - `DELETE /admin/hero/slides/:slideId/image`   drop the picture;
 * - `DELETE /admin/hero/slides/:slideId`     delete the slide.
 *
 * Every write is staff work: `@Roles(ADMIN, OWNER)` plus `@RequireStepUp()`,
 * which is the same pair the broadcast switch uses. The read stays out of
 * step-up - an admin looking at the carousel should not have to answer a code -
 * and the module applies `noStoreMiddleware`, so no proxy keeps the panel's
 * answer.
 */
@Controller('admin/hero/slides')
export class AdminHeroController {
  constructor(private readonly hero: HeroService) {}

  @Roles(Role.ADMIN, Role.OWNER)
  @Get()
  async list(): Promise<{ slides: HeroSlideView[] }> {
    return { slides: await this.hero.adminSlides() };
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Post()
  async create(
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<HeroSlideView> {
    return this.hero.create(parseHeroSlideCreate(body), this.actor(request), this.context(request));
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Put('order')
  async reorder(
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ slides: HeroSlideView[] }> {
    return {
      slides: await this.hero.reorder(
        parseHeroSlideOrder(body),
        this.actor(request),
        this.context(request),
      ),
    };
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Patch(':slideId')
  async update(
    @Param('slideId') slideId: string,
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<HeroSlideView> {
    return this.hero.update(
      parseHeroSlideId(slideId),
      parseHeroSlideUpdate(body),
      this.actor(request),
      this.context(request),
    );
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Put(':slideId/image')
  async replaceImage(
    @Param('slideId') slideId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<HeroSlideView> {
    return this.hero.replaceImage(
      parseHeroSlideId(slideId),
      parseHeroImageBody(request),
      this.actor(request),
      this.context(request),
    );
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Delete(':slideId/image')
  async clearImage(
    @Param('slideId') slideId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<HeroSlideView> {
    return this.hero.clearImage(
      parseHeroSlideId(slideId),
      this.actor(request),
      this.context(request),
    );
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Delete(':slideId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('slideId') slideId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    await this.hero.remove(parseHeroSlideId(slideId), this.actor(request), this.context(request));
  }

  /** AuthGuard runs first, so a missing principal is a wiring bug, not input. */
  private actor(request: AuthenticatedRequest): PolicySubject {
    const principal = request.auth;

    if (principal === undefined) throw new ForbiddenException();

    return { id: principal.userId, role: principal.role };
  }

  /** Request facts an audit row may carry; the service hashes the IP. */
  private context(request: AuthenticatedRequest): AccessPolicyContext {
    return { requestId: getRequestId(request), ip: request.ip ?? null };
  }
}
