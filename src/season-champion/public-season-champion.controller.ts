import { Controller, Get, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';

import { Public } from '../common/decorators/public.decorator';
import type { ErrorResponseBody } from '../common/errors/error-response';
import { refuseWhenOverLimit } from '../documents/view/view-link-limits';
import { RateLimitService } from '../rate-limit/rate-limit.service';
import { parsePublicLocaleQuery } from '../translations/translations.dto';
import {
  PUBLIC_CHAMPION_CACHE_SECONDS,
  PUBLIC_CHAMPION_LIMITS,
  PUBLIC_CHAMPION_RATE_LIMIT_SCOPE,
} from './season-champion-limits';
import { SeasonChampionService, type PublicSeasonChampionView } from './season-champion.service';

/**
 * The unauthenticated champion card the home page reads:
 *
 * - `GET /public/season-champion` returns `{ champion }`, where `champion` is
 *   `null` while the panel has picked nobody, the switch is off or the athlete's
 *   profile is no longer approved.
 *
 * The route is `@Public()` explicitly because the guard's default is deny, and
 * it spends a per-address budget before doing any work. The photo is served by
 * the existing approved-photo route, which re-checks the approval on every
 * request, so the card never carries bytes of its own.
 */
@Controller('public/season-champion')
export class PublicSeasonChampionController {
  constructor(
    private readonly champion: SeasonChampionService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Public()
  @Get()
  async read(
    @Query() query: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ champion: PublicSeasonChampionView | null } | ErrorResponseBody> {
    // Parsed first: an unknown language is a 400 and costs no budget (stage 33).
    const { locale } = parsePublicLocaleQuery(query);

    const refusal = await refuseWhenOverLimit(
      this.rateLimit,
      PUBLIC_CHAMPION_RATE_LIMIT_SCOPE,
      PUBLIC_CHAMPION_LIMITS,
      request.ip ?? request.socket?.remoteAddress ?? 'unknown',
      request,
      response,
    );

    if (refusal !== null) return refusal;

    // Set only after the limiter agreed: a 429 must never become cacheable.
    response.setHeader('Cache-Control', `public, max-age=${PUBLIC_CHAMPION_CACHE_SECONDS}`);
    response.setHeader('X-Content-Type-Options', 'nosniff');

    return { champion: await this.champion.publicChampion(locale) };
  }
}
