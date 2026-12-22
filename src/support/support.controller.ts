import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { Authenticated } from '../auth/decorators/authenticated.decorator';
import type { AuthenticatedRequest } from '../auth/guards/auth.guard';
import type { PolicySubject } from '../auth/policy/access-policy';
import { writeTooManyRequests, type ErrorResponseBody } from '../common/errors/error-response';
import { getRequestId } from '../common/middleware/request-id.middleware';
import { RateLimitService } from '../rate-limit/rate-limit.service';
import { SupportPageQueryDto, SupportThreadIdDto, SupportThreadListQueryDto } from './support.dto';
import { parseMessageBody, parseOpenThreadBody } from './support-text';
import {
  SupportService,
  type SupportConversation,
  type SupportMessageView,
  type SupportOpenedThread,
  type SupportThreadPage,
} from './support.service';

/** Counter buckets, kept apart from every other scope so limits cannot collide. */
export const SUPPORT_OPEN_RATE_LIMIT_SCOPE = 'support-thread-open';
export const SUPPORT_MESSAGE_RATE_LIMIT_SCOPE = 'support-message';

/**
 * Per-user limits, checked before any write.
 *
 * Opening a thread notifies every staff account, so it gets a tight hourly
 * budget; a message is cheap but a flood is still a flood, so it has a burst
 * window and an hourly cap. Both are per user, never per address.
 */
export const SUPPORT_OPEN_LIMITS = [{ limit: 3, windowSeconds: 3_600 }] as const;

export const SUPPORT_MESSAGE_LIMITS = [
  { limit: 10, windowSeconds: 60 },
  { limit: 60, windowSeconds: 3_600 },
] as const;

/**
 * The caller's side of support chat: `/support/...`.
 *
 * Every route is scoped by the verified principal, and a thread that belongs to
 * somebody else answers exactly like a missing one. Nothing here returns a staff
 * identity, an object key or a permanent link.
 */
@Controller('support')
export class SupportController {
  constructor(
    private readonly support: SupportService,
    private readonly rateLimit: RateLimitService,
  ) {}

  /** Opens a conversation; the first message is what every staff account is told about. */
  @Authenticated()
  @Post('threads')
  @HttpCode(HttpStatus.CREATED)
  async open(
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SupportOpenedThread | ErrorResponseBody> {
    const actor = this.actor(request);
    const parsed = parseOpenThreadBody(body);
    const refusal = await this.consume(
      SUPPORT_OPEN_RATE_LIMIT_SCOPE,
      SUPPORT_OPEN_LIMITS,
      actor.id,
      request,
      response,
    );

    if (refusal !== null) return refusal;

    return this.support.open(actor, parsed, getRequestId(request));
  }

  /** The caller's own threads, newest activity first. */
  @Authenticated()
  @Get('threads')
  async list(
    @Query() query: SupportThreadListQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<SupportThreadPage> {
    return this.support.listMine(this.actor(request), query.cursor);
  }

  /** One conversation with its latest page; `before` walks older messages. */
  @Authenticated()
  @Get('threads/:threadId')
  async conversation(
    @Param() params: SupportThreadIdDto,
    @Query() query: SupportPageQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<SupportConversation> {
    return this.support.conversation(this.actor(request), params.threadId, query.before);
  }

  /** A reply in the caller's own thread; a closed thread answers 409. */
  @Authenticated()
  @Post('threads/:threadId/messages')
  @HttpCode(HttpStatus.CREATED)
  async reply(
    @Param() params: SupportThreadIdDto,
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SupportMessageView | ErrorResponseBody> {
    const actor = this.actor(request);
    const text = parseMessageBody(body);
    const refusal = await this.consume(
      SUPPORT_MESSAGE_RATE_LIMIT_SCOPE,
      SUPPORT_MESSAGE_LIMITS,
      actor.id,
      request,
      response,
    );

    if (refusal !== null) return refusal;

    return this.support.reply(actor, params.threadId, text);
  }

  /** AuthGuard runs first, so a missing principal is a wiring bug, not input. */
  private actor(request: AuthenticatedRequest): PolicySubject {
    const principal = request.auth;

    if (principal === undefined) throw new ForbiddenException();

    return { id: principal.userId, role: principal.role };
  }

  /** Consumes a budget and reports the shared 429 envelope, if it is spent. */
  private async consume(
    scope: string,
    limits: readonly { readonly limit: number; readonly windowSeconds: number }[],
    userId: string,
    request: AuthenticatedRequest,
    response: Response,
  ): Promise<ErrorResponseBody | null> {
    for (const limit of limits) {
      const decision = await this.rateLimit.consume({ scope, identifier: userId, ...limit });

      if (!decision.allowed) {
        return writeTooManyRequests(response, request, decision.retryAfterSeconds);
      }
    }

    return null;
  }
}
