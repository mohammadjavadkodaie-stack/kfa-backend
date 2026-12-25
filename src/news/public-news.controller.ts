import { Controller, Get, HttpStatus, Param, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../common/decorators/public.decorator';
import type { ErrorResponseBody } from '../common/errors/error-response';
import { refuseWhenOverLimit } from '../documents/view/view-link-limits';
import { RateLimitService } from '../rate-limit/rate-limit.service';
import { parsePublicNewsItemQuery, parsePublicNewsQuery } from './news.dto';
import {
  PUBLIC_NEWS_CACHE_SECONDS,
  PUBLIC_NEWS_IMAGE_CACHE_SECONDS,
  PUBLIC_NEWS_IMAGE_LIMITS,
  PUBLIC_NEWS_IMAGE_RATE_LIMIT_SCOPE,
  PUBLIC_NEWS_LIST_LIMITS,
  PUBLIC_NEWS_LIST_RATE_LIMIT_SCOPE,
  PUBLIC_NEWS_READ_LIMITS,
  PUBLIC_NEWS_READ_RATE_LIMIT_SCOPE,
} from './news-limits';
import { PublicNewsService, type PublicNewsItem, type PublicNewsPage } from './public-news.service';

/**
 * The unauthenticated news page, read only:
 *
 * - `GET /public/news?limit=&cursor=&locale=` returns one page, newest first;
 * - `GET /public/news/:id?locale=` returns one item;
 * - `GET /public/news/:id/image` serves the optional picture.
 *
 * All three are marked `@Public()` explicitly, spend a per-address budget and
 * are parsed before a counter is charged. A malformed id is the same generic
 * 404 as a missing item, so the routes cannot be used to enumerate what exists.
 */
@Controller('public/news')
export class PublicNewsController {
  constructor(
    private readonly news: PublicNewsService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Public()
  @Get()
  async list(
    @Query() query: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PublicNewsPage | ErrorResponseBody> {
    // Parsed first: a malformed or unknown query key is a 400 and costs no budget.
    const page = parsePublicNewsQuery(query);

    const refusal = await this.refuse(
      PUBLIC_NEWS_LIST_RATE_LIMIT_SCOPE,
      PUBLIC_NEWS_LIST_LIMITS,
      request,
      response,
    );

    if (refusal !== null) return refusal;

    // Set only after the limiter agreed: a 429 must never become publicly cacheable.
    this.harden(response);

    return this.news.list(page);
  }

  @Public()
  @Get(':id')
  async read(
    @Param('id') id: string,
    @Query() query: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PublicNewsItem | ErrorResponseBody> {
    const { locale } = parsePublicNewsItemQuery(query);

    const refusal = await this.refuse(
      PUBLIC_NEWS_READ_RATE_LIMIT_SCOPE,
      PUBLIC_NEWS_READ_LIMITS,
      request,
      response,
    );

    if (refusal !== null) return refusal;

    this.harden(response);

    return this.news.read(id, locale);
  }

  @Public()
  @Get(':id/image')
  async image(
    @Param('id') id: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    // The headers come first, so a refusal and a picture differ in nothing but
    // the status and the body.
    response.setHeader('X-Content-Type-Options', 'nosniff');

    const refusal = await this.refuse(
      PUBLIC_NEWS_IMAGE_RATE_LIMIT_SCOPE,
      PUBLIC_NEWS_IMAGE_LIMITS,
      request,
      response,
    );

    if (refusal !== null) {
      response.json(refusal);
      return;
    }

    const image = await this.news.image(id);

    if (image === null) {
      response.status(HttpStatus.NOT_FOUND).end();
      return;
    }

    // A replaced picture changes its digest, so the old copy is refused by the
    // ETag while a proxy still answers most requests from cache.
    const etag = `"${image.sha256}"`;
    response.setHeader('ETag', etag);
    response.setHeader(
      'Cache-Control',
      `public, max-age=${PUBLIC_NEWS_IMAGE_CACHE_SECONDS}, must-revalidate`,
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

  /** Consumes the per-address budget; the caller's id is not known here. */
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

  /** The headers every successful JSON answer carries. */
  private harden(response: Response): void {
    response.setHeader('Cache-Control', `public, max-age=${PUBLIC_NEWS_CACHE_SECONDS}`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
  }
}
