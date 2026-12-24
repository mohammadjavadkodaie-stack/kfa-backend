import { Controller, Get, Param, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../common/decorators/public.decorator';
import type { ErrorResponseBody } from '../common/errors/error-response';
import { refuseWhenOverLimit } from '../documents/view/view-link-limits';
import { RateLimitService } from '../rate-limit/rate-limit.service';
import { parsePublicArchiveQuery } from './archive.dto';
import {
  PUBLIC_ARCHIVE_CACHE_SECONDS,
  PUBLIC_ARCHIVE_LIST_LIMITS,
  PUBLIC_ARCHIVE_LIST_RATE_LIMIT_SCOPE,
  PUBLIC_ARCHIVE_READ_LIMITS,
  PUBLIC_ARCHIVE_READ_RATE_LIMIT_SCOPE,
} from './archive-limits';
import {
  PublicArchiveService,
  type PublicArchiveItem,
  type PublicArchivePage,
} from './public-archive.service';

/**
 * The unauthenticated archive, read only:
 *
 * - `GET /public/archive?limit=&cursor=` returns one page, newest event first;
 * - `GET /public/archive/:id` returns one video.
 *
 * Both routes are marked `@Public()` explicitly: the guard's default is deny, so
 * nothing becomes reachable by accident. Neither takes a caller identity, so
 * both spend a per-address budget, and the list is parsed before a counter is
 * charged. A malformed id is the same generic 404 as a missing row, so the
 * route cannot be used to enumerate what exists.
 */
@Controller('public/archive')
export class PublicArchiveController {
  constructor(
    private readonly archive: PublicArchiveService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Public()
  @Get()
  async list(
    @Query() query: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PublicArchivePage | ErrorResponseBody> {
    // Parsed first: a malformed or unknown query key is a 400 and costs no budget.
    const page = parsePublicArchiveQuery(query);

    const refusal = await this.refuse(
      PUBLIC_ARCHIVE_LIST_RATE_LIMIT_SCOPE,
      PUBLIC_ARCHIVE_LIST_LIMITS,
      request,
      response,
    );

    if (refusal !== null) return refusal;

    // Set only after the limiter agreed: a 429 must never become publicly cacheable.
    this.harden(response);

    return this.archive.list(page);
  }

  @Public()
  @Get(':id')
  async read(
    @Param('id') id: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PublicArchiveItem | ErrorResponseBody> {
    const refusal = await this.refuse(
      PUBLIC_ARCHIVE_READ_RATE_LIMIT_SCOPE,
      PUBLIC_ARCHIVE_READ_LIMITS,
      request,
      response,
    );

    if (refusal !== null) return refusal;

    this.harden(response);

    return this.archive.read(id);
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

  /** The headers every successful answer carries. */
  private harden(response: Response): void {
    response.setHeader('Cache-Control', `public, max-age=${PUBLIC_ARCHIVE_CACHE_SECONDS}`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
  }
}
