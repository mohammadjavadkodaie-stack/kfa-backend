import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Put,
  Query,
  Req,
} from '@nestjs/common';

import { Roles } from '../auth/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../auth/guards/auth.guard';
import type { PolicySubject } from '../auth/policy/access-policy';
import type { AccessPolicyContext } from '../auth/policy/access-policy.service';
import { Role } from '../auth/roles';
import { RequireStepUp } from '../auth/totp/step-up.guard';
import { getRequestId } from '../common/middleware/request-id.middleware';
import { parseChampionSave, parseChampionSearchQuery } from './season-champion.dto';
import {
  SeasonChampionService,
  type AdminSeasonChampionView,
  type ChampionCandidateView,
} from './season-champion.service';

/**
 * The season-champion card in the admin panel:
 *
 * - `GET    /admin/season-champion`            the current pick, hidden or not;
 * - `GET    /admin/season-champion/athletes`   approved athletes to pick from;
 * - `PUT    /admin/season-champion`            pick one, title and switch;
 * - `DELETE /admin/season-champion`            remove the card.
 *
 * Every write is staff work: `@Roles(ADMIN, OWNER)` plus `@RequireStepUp()`, the
 * same pair the hero slides use. The two reads stay out of step-up - an admin
 * opening the page should not have to answer a code to see a name - and the
 * module applies `noStoreMiddleware`, so no proxy keeps the panel's answer. The
 * picker only ever lists APPROVED profiles, which is the same rule the save
 * enforces before it writes.
 */
@Controller('admin/season-champion')
export class AdminSeasonChampionController {
  constructor(private readonly champion: SeasonChampionService) {}

  @Roles(Role.ADMIN, Role.OWNER)
  @Get()
  async read(): Promise<{ champion: AdminSeasonChampionView | null }> {
    return { champion: await this.champion.adminChampion() };
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @Get('athletes')
  async search(@Query() query: unknown): Promise<{ athletes: ChampionCandidateView[] }> {
    return { athletes: await this.champion.searchAthletes(parseChampionSearchQuery(query)) };
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Put()
  async save(
    // zod is the whole gate, so the global pipe skips the untyped body.
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<AdminSeasonChampionView> {
    return this.champion.save(parseChampionSave(body), this.actor(request), this.context(request));
  }

  @Roles(Role.ADMIN, Role.OWNER)
  @RequireStepUp()
  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  async clear(@Req() request: AuthenticatedRequest): Promise<void> {
    await this.champion.clear(this.actor(request), this.context(request));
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
