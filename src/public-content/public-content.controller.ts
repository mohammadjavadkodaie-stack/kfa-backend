import { Controller, Get, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';

import { Public } from '../common/decorators/public.decorator';
import type { ErrorResponseBody } from '../common/errors/error-response';
import { refuseWhenOverLimit } from '../documents/view/view-link-limits';
import { RateLimitService } from '../rate-limit/rate-limit.service';
import {
  PUBLIC_CONTENT_CACHE_SECONDS,
  PUBLIC_CONTENT_LIST_LIMITS,
  PUBLIC_CONTENT_LIST_RATE_LIMIT_SCOPE,
} from './public-content.constants';
import {
  parsePublicAthletesQuery,
  parsePublicEventsQuery,
  parsePublicStandingsQuery,
} from './public-content.dto';
import {
  PublicContentService,
  type PublicAthletePage,
  type PublicEventPage,
  type PublicStandingsCategories,
  type PublicStandingsPage,
  type PublicStatsView,
} from './public-content.service';

/**
 * The unauthenticated content routes the public pages read (stage 24):
 *
 * - `GET /public/events` - one page of the calendar, soonest first;
 * - `GET /public/stats` - the four numbers of the home stats bar;
 * - `GET /public/standings` and `GET /public/standings/categories` - the
 *   leaderboard page and the vocabulary its filters speak;
 * - `GET /public/athletes` and `GET /public/athlete-countries` - the athlete
 *   directory and its country filter. The country list cannot live under
 *   `/public/athletes/...`: the resume route (`:athleteProfileId`) is declared
 *   first and would take `countries` for an id, so it has its own path.
 *
 * All six are `@Public()` explicitly because the guard's default is deny. The
 * caller has no identity, so every route parses its query first (a malformed or
 * unknown key is the generic 400 and costs no budget) and then spends one
 * per-address budget. The cache headers are set only after the limiter agreed,
 * so a 429 never becomes publicly cacheable.
 */
@Controller('public')
export class PublicContentController {
  constructor(
    private readonly content: PublicContentService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Public()
  @Get('events')
  async events(
    @Query() query: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PublicEventPage | ErrorResponseBody> {
    const parsed = parsePublicEventsQuery(query);

    return this.answer(request, response, () => this.content.events(parsed));
  }

  @Public()
  @Get('stats')
  async stats(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PublicStatsView | ErrorResponseBody> {
    return this.answer(request, response, () => this.content.stats());
  }

  @Public()
  @Get('standings/categories')
  categories(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PublicStandingsCategories | ErrorResponseBody> {
    return this.answer(request, response, async () => this.content.categories());
  }

  @Public()
  @Get('standings')
  async standings(
    @Query() query: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PublicStandingsPage | ErrorResponseBody> {
    const parsed = parsePublicStandingsQuery(query);

    return this.answer(request, response, () => this.content.standings(parsed));
  }

  @Public()
  @Get('athletes')
  async athletes(
    @Query() query: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PublicAthletePage | ErrorResponseBody> {
    const parsed = parsePublicAthletesQuery(query);

    return this.answer(request, response, () => this.content.athletes(parsed));
  }

  @Public()
  @Get('athlete-countries')
  async countries(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ countries: string[] } | ErrorResponseBody> {
    return this.answer(request, response, async () => ({
      countries: await this.content.countries(),
    }));
  }

  /** One shape for every route: budget first, headers next, then the answer. */
  private async answer<T>(
    request: Request,
    response: Response,
    read: () => Promise<T>,
  ): Promise<T | ErrorResponseBody> {
    const refusal = await refuseWhenOverLimit(
      this.rateLimit,
      PUBLIC_CONTENT_LIST_RATE_LIMIT_SCOPE,
      PUBLIC_CONTENT_LIST_LIMITS,
      request.ip ?? request.socket?.remoteAddress ?? 'unknown',
      request,
      response,
    );

    if (refusal !== null) return refusal;

    const body = await read();

    response.setHeader('Cache-Control', `public, max-age=${PUBLIC_CONTENT_CACHE_SECONDS}`);
    response.setHeader('X-Content-Type-Options', 'nosniff');

    return body;
  }
}
