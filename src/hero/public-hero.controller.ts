import { Controller, Get, Param, Query, Req, Res, HttpStatus } from '@nestjs/common';
import type { Request, Response } from 'express';

import { Public } from '../common/decorators/public.decorator';
import type { ErrorResponseBody } from '../common/errors/error-response';
import { refuseWhenOverLimit } from '../documents/view/view-link-limits';
import { RateLimitService } from '../rate-limit/rate-limit.service';
import { parsePublicLocaleQuery } from '../translations/translations.dto';
import { parseHeroSlideId } from './hero.dto';
import {
  PUBLIC_HERO_IMAGE_CACHE_SECONDS,
  PUBLIC_HERO_IMAGE_LIMITS,
  PUBLIC_HERO_IMAGE_RATE_LIMIT_SCOPE,
  PUBLIC_HERO_LIST_CACHE_SECONDS,
  PUBLIC_HERO_LIST_LIMITS,
  PUBLIC_HERO_LIST_RATE_LIMIT_SCOPE,
} from './hero-limits';
import { HeroService, type HeroSlideView } from './hero.service';

/**
 * The unauthenticated hero surface the home page reads:
 *
 * - `GET /public/hero` lists the enabled slides in the admin's order, metadata
 *   only;
 * - `GET /public/hero/slides/:slideId/image` serves one slide's picture.
 *
 * Both are `@Public()` explicitly because the guard's default is deny, and both
 * spend a per-address budget before doing any work. A malformed id is the
 * generic 400 and a missing picture the same generic 404 as an unknown slide, so
 * the route never says which slide ids exist.
 */
@Controller('public/hero')
export class PublicHeroController {
  constructor(
    private readonly hero: HeroService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Public()
  @Get()
  async list(
    @Query() query: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ slides: HeroSlideView[] } | ErrorResponseBody> {
    // Parsed first: an unknown language is a 400 and costs no budget (stage 33).
    const { locale } = parsePublicLocaleQuery(query);

    const refusal = await this.refuse(
      PUBLIC_HERO_LIST_RATE_LIMIT_SCOPE,
      PUBLIC_HERO_LIST_LIMITS,
      request,
      response,
    );

    if (refusal !== null) return refusal;

    // Set only after the limiter agreed: a 429 must never become cacheable.
    response.setHeader('Cache-Control', `public, max-age=${PUBLIC_HERO_LIST_CACHE_SECONDS}`);
    response.setHeader('X-Content-Type-Options', 'nosniff');

    return { slides: await this.hero.publicSlides(locale) };
  }

  @Public()
  @Get('slides/:slideId/image')
  async image(
    @Param('slideId') slideId: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    // The headers come first, so a refusal and a picture differ in nothing but
    // the status and the body.
    this.harden(response);

    const refusal = await this.refuse(
      PUBLIC_HERO_IMAGE_RATE_LIMIT_SCOPE,
      PUBLIC_HERO_IMAGE_LIMITS,
      request,
      response,
    );

    if (refusal !== null) {
      response.json(refusal);
      return;
    }

    const image = await this.hero.image(parseHeroSlideId(slideId));

    if (image === null) {
      response.status(HttpStatus.NOT_FOUND).end();
      return;
    }

    // A replaced picture changes its digest, so the old copy is refused by the
    // ETag while the CDN still answers most requests from cache.
    const etag = `"${image.sha256}"`;
    response.setHeader('ETag', etag);
    response.setHeader(
      'Cache-Control',
      `public, max-age=${PUBLIC_HERO_IMAGE_CACHE_SECONDS}, must-revalidate`,
    );

    if (request.headers['if-none-match'] === etag) {
      response.status(HttpStatus.NOT_MODIFIED).end();
      return;
    }

    response.setHeader('Content-Type', image.contentType);
    response.setHeader('Content-Length', String(image.bytes.length));
    response.status(HttpStatus.OK);
    response.end(image.bytes);
  }

  /** Consumes the per-address budget; the caller's identity is not known here. */
  private refuse(
    scope: string,
    limits: readonly { readonly limit: number; readonly windowSeconds: number }[],
    request: Request,
    response: Response,
  ): Promise<ErrorResponseBody | null> {
    return refuseWhenOverLimit(
      this.rateLimit,
      scope,
      limits,
      request.ip ?? request.socket?.remoteAddress ?? 'unknown',
      request,
      response,
    );
  }

  /**
   * The headers every answer of the image route carries: the browser must trust
   * the declared type and nothing else, and the bytes must never run as a
   * document. Unlike an identity document, a hero picture is public on purpose
   * and is served from another origin, so it may be shared cross-origin.
   */
  private harden(response: Response): void {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Disposition', 'inline');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  }
}
