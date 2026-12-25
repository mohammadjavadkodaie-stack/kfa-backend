import { Controller, Get, HttpStatus, Param, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../common/decorators/public.decorator';
import type { ErrorResponseBody } from '../common/errors/error-response';
import { refuseWhenOverLimit } from '../documents/view/view-link-limits';
import { RateLimitService } from '../rate-limit/rate-limit.service';
import { parsePublicMemberQuery } from './member.dto';
import {
  PUBLIC_MEMBERS_CACHE_SECONDS,
  PUBLIC_MEMBERS_LIST_LIMITS,
  PUBLIC_MEMBERS_LIST_RATE_LIMIT_SCOPE,
  PUBLIC_MEMBERS_PHOTO_CACHE_SECONDS,
  PUBLIC_MEMBERS_PHOTO_LIMITS,
  PUBLIC_MEMBERS_PHOTO_RATE_LIMIT_SCOPE,
  PUBLIC_MEMBERS_READ_LIMITS,
  PUBLIC_MEMBERS_READ_RATE_LIMIT_SCOPE,
} from './member-limits';
import {
  PublicMembersService,
  type PublicMember,
  type PublicMembersList,
} from './public-members.service';

/**
 * The unauthenticated board members pages, read only:
 *
 * - `GET /public/members?locale=` returns the whole board in printed order;
 * - `GET /public/members/:id?locale=` returns one member;
 * - `GET /public/members/:id/photo` serves the portrait.
 *
 * All three are marked `@Public()` explicitly, spend a per-address budget and
 * are parsed before a counter is charged. A malformed id is the same generic
 * 404 as a missing member, so the routes cannot be used to enumerate what exists.
 */
@Controller('public/members')
export class PublicMembersController {
  constructor(
    private readonly members: PublicMembersService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Public()
  @Get()
  async list(
    @Query() query: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PublicMembersList | ErrorResponseBody> {
    // Parsed first: a malformed or unknown query key is a 400 and costs no budget.
    const page = parsePublicMemberQuery(query);

    const refusal = await this.refuse(
      PUBLIC_MEMBERS_LIST_RATE_LIMIT_SCOPE,
      PUBLIC_MEMBERS_LIST_LIMITS,
      request,
      response,
    );

    if (refusal !== null) return refusal;

    // Set only after the limiter agreed: a 429 must never become publicly cacheable.
    this.harden(response);

    return this.members.list(page);
  }

  @Public()
  @Get(':id')
  async read(
    @Param('id') id: string,
    @Query() query: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PublicMember | ErrorResponseBody> {
    const { locale } = parsePublicMemberQuery(query);

    const refusal = await this.refuse(
      PUBLIC_MEMBERS_READ_RATE_LIMIT_SCOPE,
      PUBLIC_MEMBERS_READ_LIMITS,
      request,
      response,
    );

    if (refusal !== null) return refusal;

    this.harden(response);

    return this.members.read(id, locale);
  }

  @Public()
  @Get(':id/photo')
  async photo(
    @Param('id') id: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    // The headers come first, so a refusal and a picture differ in nothing but
    // the status and the body.
    response.setHeader('X-Content-Type-Options', 'nosniff');

    const refusal = await this.refuse(
      PUBLIC_MEMBERS_PHOTO_RATE_LIMIT_SCOPE,
      PUBLIC_MEMBERS_PHOTO_LIMITS,
      request,
      response,
    );

    if (refusal !== null) {
      response.json(refusal);
      return;
    }

    const image = await this.members.photo(id);

    if (image === null) {
      response.status(HttpStatus.NOT_FOUND).end();
      return;
    }

    // A replaced portrait changes its digest, so the old copy is refused by the
    // ETag while a proxy still answers most requests from cache.
    const etag = `"${image.sha256}"`;
    response.setHeader('ETag', etag);
    response.setHeader(
      'Cache-Control',
      `public, max-age=${PUBLIC_MEMBERS_PHOTO_CACHE_SECONDS}, must-revalidate`,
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
    response.setHeader('Cache-Control', `public, max-age=${PUBLIC_MEMBERS_CACHE_SECONDS}`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
  }
}
