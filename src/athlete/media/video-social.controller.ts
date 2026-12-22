import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { Authenticated } from '../../auth/decorators/authenticated.decorator';
import type { AuthenticatedRequest } from '../../auth/guards/auth.guard';
import type { PolicySubject } from '../../auth/policy/access-policy';
import { writeTooManyRequests, type ErrorResponseBody } from '../../common/errors/error-response';
import { RateLimitService } from '../../rate-limit/rate-limit.service';
import { parseCommentBody, parseReportBody } from './video.dto';
import { VideosService, type CommentView } from './videos.service';

const videoIdSchema = z.uuid();
const commentIdSchema = z.uuid();

const LIKE_SCOPE = 'video-like';
const COMMENT_SCOPE = 'video-comment';
const REPORT_SCOPE = 'video-report';

/**
 * What a signed-in visitor does around a clip: like it, comment on it, report it.
 *
 * All of it is scoped to an APPROVED clip - the service asks the repository for
 * one - so a pending clip cannot collect likes or comments before a reviewer has
 * seen it.
 */
@Controller('videos')
@Authenticated()
export class VideoSocialController {
  constructor(
    private readonly videos: VideosService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Post(':videoId/like')
  @HttpCode(HttpStatus.OK)
  async like(
    @Param('videoId') videoId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ liked: boolean; count: number }> {
    return this.videos.like(this.actor(request), videoIdSchema.parse(videoId));
  }

  @Delete(':videoId/like')
  @HttpCode(HttpStatus.OK)
  async unlike(
    @Param('videoId') videoId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ liked: boolean; count: number }> {
    return this.videos.unlike(this.actor(request), videoIdSchema.parse(videoId));
  }

  @Post(':videoId/comments')
  @HttpCode(HttpStatus.CREATED)
  async comment(
    @Param('videoId') videoId: string,
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CommentView | ErrorResponseBody> {
    const actor = this.actor(request);
    const text = parseCommentBody(body);
    const refusal =
      (await this.limit(COMMENT_SCOPE, actor.id, 5, 60, request, response)) ??
      (await this.limit(COMMENT_SCOPE, actor.id, 30, 3_600, request, response));

    if (refusal !== null) return refusal;

    return this.videos.comment(actor, videoIdSchema.parse(videoId), text);
  }

  @Delete(':videoId/comments/:commentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeComment(
    @Param('videoId') videoId: string,
    @Param('commentId') commentId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    await this.videos.deleteComment(
      this.actor(request),
      videoIdSchema.parse(videoId),
      commentIdSchema.parse(commentId),
    );
  }

  @Post(':videoId/report')
  @HttpCode(HttpStatus.CREATED)
  async report(
    @Param('videoId') videoId: string,
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ status: 'recorded' | 'already' } | ErrorResponseBody> {
    const actor = this.actor(request);
    const { reason, note } = parseReportBody(body);
    const refusal = await this.limit(REPORT_SCOPE, actor.id, 10, 3_600, request, response);

    if (refusal !== null) return refusal;

    return this.videos.report(actor, videoIdSchema.parse(videoId), reason, note);
  }

  private async limit(
    scope: string,
    userId: string,
    limit: number,
    windowSeconds: number,
    request: AuthenticatedRequest,
    response: Response,
  ): Promise<ErrorResponseBody | null> {
    const decision = await this.rateLimit.consume({
      scope,
      identifier: userId,
      limit,
      windowSeconds,
    });

    return decision.allowed
      ? null
      : writeTooManyRequests(response, request, decision.retryAfterSeconds);
  }

  private actor(request: AuthenticatedRequest): PolicySubject {
    const principal = request.auth;

    if (principal === undefined) throw new ForbiddenException();

    return { id: principal.userId, role: principal.role };
  }
}
