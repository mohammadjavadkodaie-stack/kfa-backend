import { Body, Controller, ForbiddenException, Get, Param, Put, Query, Req } from '@nestjs/common';

import { Roles } from '../auth/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../auth/guards/auth.guard';
import type { PolicySubject } from '../auth/policy/access-policy';
import { Role } from '../auth/roles';
import { RequireStepUp } from '../auth/totp/step-up.guard';
import {
  parseEntityId,
  parseTranslationEntityType,
  parseTranslationListQuery,
  parseTranslationWrite,
} from './translations.dto';
import {
  TranslationsService,
  type TranslationListPage,
  type TranslationView,
} from './translations.service';

/**
 * The "other languages" page of the admin panel (stage 33):
 *
 * - `GET /admin/translations/:entityType?q=&limit=&cursor=` one page of items;
 * - `GET /admin/translations/:entityType/:entityId`         one item, three languages;
 * - `PUT /admin/translations/:entityType/:entityId`         save the three languages.
 *
 * The guard stack is the staff write stack: `@Roles(ADMIN, OWNER)` on every
 * route and `@RequireStepUp()` on the write. An entity type the site does not
 * know and an id that names no live entity are the same generic 404, so the
 * route never confirms what exists.
 */
@Controller('admin/translations')
export class AdminTranslationsController {
  constructor(private readonly translations: TranslationsService) {}

  @Roles(Role.ADMIN, Role.OWNER)
  @Get(':entityType')
  async list(
    @Param('entityType') entityType: string,
    @Query() query: unknown,
  ): Promise<TranslationListPage> {
    return this.translations.list(
      parseTranslationEntityType(entityType),
      parseTranslationListQuery(query),
    );
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @Get(':entityType/:entityId')
  async read(
    @Param('entityType') entityType: string,
    @Param('entityId') entityId: string,
  ): Promise<TranslationView> {
    return this.translations.read(parseTranslationEntityType(entityType), parseEntityId(entityId));
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Put(':entityType/:entityId')
  async save(
    @Param('entityType') entityType: string,
    @Param('entityId') entityId: string,
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<TranslationView> {
    const type = parseTranslationEntityType(entityType);

    return this.translations.save(
      type,
      parseEntityId(entityId),
      parseTranslationWrite(type, body),
      this.actor(request).id,
    );
  }

  /** AuthGuard runs first, so a missing principal is a wiring bug, not input. */
  private actor(request: AuthenticatedRequest): PolicySubject {
    const principal = request.auth;

    if (principal === undefined) throw new ForbiddenException();

    return { id: principal.userId, role: principal.role };
  }
}
