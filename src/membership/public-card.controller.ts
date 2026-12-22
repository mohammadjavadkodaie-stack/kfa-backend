import { BadRequestException, Controller, Get, Param, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../common/decorators/public.decorator';
import type { ErrorResponseBody } from '../common/errors/error-response';
import { refuseWhenOverLimit } from '../documents/view/view-link-limits';
import { RateLimitService } from '../rate-limit/rate-limit.service';
import { parseCardCode } from './membership.dto';
import {
  PUBLIC_CARD_CACHE_SECONDS,
  PUBLIC_CARD_LIMITS,
  PUBLIC_CARD_RATE_LIMIT_SCOPE,
} from './membership.constants';
import { MembershipService, type CardVerificationView } from './membership.service';

/**
 * The address a card's QR code opens:
 *
 *   GET /public/cards/:code  -> { valid, status, serial, holderName, period, … }
 *
 * It is `@Public()` explicitly, because the guard's default is deny: the caller
 * is a stranger at a gate holding a card, not a signed-in account. The code in
 * the path is the whole credential, which is why the read spends a per-address
 * budget, why an unknown and a revoked code answer the same generic 404, and why
 * the answer is never cached for longer than the revocation needs.
 */
@Controller('public/cards')
export class PublicCardController {
  constructor(
    private readonly membership: MembershipService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Public()
  @Get(':code')
  async read(
    @Param('code') code: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CardVerificationView | ErrorResponseBody> {
    const normalized = parseCardCode(code);

    if (normalized === null) throw new BadRequestException();

    const refusal = await refuseWhenOverLimit(
      this.rateLimit,
      PUBLIC_CARD_RATE_LIMIT_SCOPE,
      PUBLIC_CARD_LIMITS,
      request.ip ?? request.socket?.remoteAddress ?? 'unknown',
      request,
      response,
    );

    if (refusal !== null) return refusal;

    // Set only after the limiter agreed: a 429 must never become cacheable.
    response.setHeader('Cache-Control', `public, max-age=${PUBLIC_CARD_CACHE_SECONDS}`);
    response.setHeader('X-Content-Type-Options', 'nosniff');

    return this.membership.verify(normalized);
  }
}
