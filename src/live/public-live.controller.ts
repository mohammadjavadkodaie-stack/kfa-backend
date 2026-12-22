import { Controller, Get, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../common/decorators/public.decorator';
import type { ErrorResponseBody } from '../common/errors/error-response';
import { refuseWhenOverLimit } from '../documents/view/view-link-limits';
import { RateLimitService } from '../rate-limit/rate-limit.service';
import {
  PUBLIC_LIVE_CACHE_SECONDS,
  PUBLIC_LIVE_LIMITS,
  PUBLIC_LIVE_RATE_LIMIT_SCOPE,
} from './live-limits';
import { LiveService, type PublicLiveView } from './live.service';

/**
 * The unauthenticated broadcast state:
 *
 * - `GET /public/live` returns `{ live, videoId }`.
 *
 * It is `@Public()` explicitly because the guard's default is deny. The caller
 * has no identity, so the read spends a per-address budget, and a short public
 * lifetime lets a proxy absorb a crowd while a switch still lands quickly.
 * Nothing here says who is broadcasting beyond the id itself: the page builds
 * the player from it.
 */
@Controller('public/live')
export class PublicLiveController {
  constructor(
    private readonly live: LiveService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Public()
  @Get()
  async read(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PublicLiveView | ErrorResponseBody> {
    const refusal = await refuseWhenOverLimit(
      this.rateLimit,
      PUBLIC_LIVE_RATE_LIMIT_SCOPE,
      PUBLIC_LIVE_LIMITS,
      request.ip ?? request.socket?.remoteAddress ?? 'unknown',
      request,
      response,
    );

    if (refusal !== null) return refusal;

    // Set only after the limiter agreed: a 429 must never become cacheable.
    response.setHeader('Cache-Control', `public, max-age=${PUBLIC_LIVE_CACHE_SECONDS}`);
    response.setHeader('X-Content-Type-Options', 'nosniff');

    return this.live.publicState();
  }
}
