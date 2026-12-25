import { Controller, Get, Param, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';

import { Public } from '../../common/decorators/public.decorator';
import type { ErrorResponseBody } from '../../common/errors/error-response';
import { refuseWhenOverLimit } from '../../documents/view/view-link-limits';
import { RateLimitService } from '../../rate-limit/rate-limit.service';
import { parseAthleteProfileId } from './athlete-resume.dto';
import { AthleteResumeService, type AthleteResumeView } from './athlete-resume.service';
import { parsePublicLocaleQuery } from '../../translations/translations.dto';

/** Per-address budget of the public resume; a page view is one request. */
export const PUBLIC_RESUME_RATE_LIMIT_SCOPE = 'public-athlete-resume';
export const PUBLIC_RESUME_LIMITS = [
  { limit: 120, windowSeconds: 60 },
  { limit: 1_200, windowSeconds: 3_600 },
] as const;

/** How long a proxy may keep one public resume. */
export const PUBLIC_RESUME_CACHE_SECONDS = 30;

/**
 * `GET /public/athletes/:id` - the public athlete resume.
 *
 * Marked `@Public()` explicitly because the guard's default is deny. The caller
 * has no identity, so the route spends a per-address budget before any lookup,
 * a malformed id is the generic 400 and an unpublished profile the same generic
 * 404 as a missing one.
 */
@Controller('public/athletes')
export class PublicAthleteResumeController {
  constructor(
    private readonly resume: AthleteResumeService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Public()
  @Get(':athleteProfileId')
  async read(
    @Param('athleteProfileId') athleteProfileId: string,
    @Query() query: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AthleteResumeView | ErrorResponseBody> {
    // Parsed first: a malformed locale is a 400 and costs no budget (stage 33).
    const { locale } = parsePublicLocaleQuery(query);

    const refusal = await refuseWhenOverLimit(
      this.rateLimit,
      PUBLIC_RESUME_RATE_LIMIT_SCOPE,
      PUBLIC_RESUME_LIMITS,
      request.ip ?? request.socket?.remoteAddress ?? 'unknown',
      request,
      response,
    );

    if (refusal !== null) return refusal;

    const view = await this.resume.read(parseAthleteProfileId(athleteProfileId), locale);

    // Set only after the limiter agreed and the profile was found, so a 404 or a
    // 429 never becomes cacheable.
    response.setHeader('Cache-Control', `public, max-age=${PUBLIC_RESUME_CACHE_SECONDS}`);
    response.setHeader('X-Content-Type-Options', 'nosniff');

    return view;
  }
}
