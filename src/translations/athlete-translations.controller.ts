import { Body, Controller, ForbiddenException, Get, Put, Req } from '@nestjs/common';

import { Authenticated } from '../auth/decorators/authenticated.decorator';
import type { AuthenticatedRequest } from '../auth/guards/auth.guard';
import type { PolicySubject } from '../auth/policy/access-policy';
import { parseTranslationWrite } from './translations.dto';
import { TranslationsService, type TranslationView } from './translations.service';

/**
 * The athlete's own "other languages" form (stage 33):
 *
 * - `GET /athlete/translations` the headline and belt of the own profile;
 * - `PUT /athlete/translations` save them in English, Turkish and Arabic.
 *
 * There is no id in the path or the body: the owner is the verified principal,
 * so one account can never address another profile's text. An account without a
 * profile gets the generic 404, exactly like the profile's own read.
 */
@Controller('athlete/translations')
export class AthleteTranslationsController {
  constructor(private readonly translations: TranslationsService) {}

  @Authenticated()
  @Get()
  read(@Req() request: AuthenticatedRequest): Promise<TranslationView> {
    return this.translations.readOwnProfile(this.actor(request).id);
  }

  @Authenticated()
  @Put()
  save(@Body() body: unknown, @Req() request: AuthenticatedRequest): Promise<TranslationView> {
    return this.translations.saveOwnProfile(
      this.actor(request).id,
      parseTranslationWrite('athlete_profile', body),
    );
  }

  /** AuthGuard runs first, so a missing principal is a wiring bug, not input. */
  private actor(request: AuthenticatedRequest): PolicySubject {
    const principal = request.auth;

    if (principal === undefined) throw new ForbiddenException();

    return { id: principal.userId, role: principal.role };
  }
}
