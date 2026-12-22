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
} from '@nestjs/common';
import { z } from 'zod';
import type { AuthenticatedRequest } from '../auth/guards/auth.guard';
import type { AccessPolicyContext } from '../auth/policy/access-policy.service';
import type { PolicySubject } from '../auth/policy/access-policy';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../auth/roles';
import { RequireStepUp } from '../auth/totp/step-up.guard';
import { getRequestId } from '../common/middleware/request-id.middleware';
import {
  parsePageQuery,
  parseRejectionReason,
  parseTakedownReason,
} from '../athlete/media/video.dto';
import {
  VideosService,
  type VideoReviewItem,
  type VideoView,
} from '../athlete/media/videos.service';

const videoIdSchema = z.uuid();

/**
 * The moderation queue for athlete clips.
 *
 * Metadata only: the reviewer sees the caption, the duration, the size and the
 * report count, never the bytes. A decision needs a fresh second factor, nobody
 * decides on their own clip, and a rejection carries a reason that is required -
 * the athlete has to know what to fix.
 */
@Controller('staff/video-reviews')
@Roles(Role.ADMIN, Role.OWNER)
export class VideoReviewController {
  constructor(private readonly videos: VideosService) {}

  @Get()
  async queue(
    @Query() query: unknown,
  ): Promise<{ items: VideoReviewItem[]; nextCursor: string | null }> {
    return this.videos.queue(parsePageQuery(query).cursor);
  }

  @Get('reported')
  async reported(): Promise<{ items: VideoReviewItem[] }> {
    return this.videos.reported();
  }

  @RequireStepUp()
  @Post(':videoId/approve')
  @HttpCode(HttpStatus.OK)
  async approve(
    @Param('videoId') videoId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<VideoView> {
    return this.videos.approve(
      this.actor(request),
      videoIdSchema.parse(videoId),
      this.context(request),
    );
  }

  @RequireStepUp()
  @Post(':videoId/reject')
  @HttpCode(HttpStatus.OK)
  async reject(
    @Param('videoId') videoId: string,
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<VideoView> {
    return this.videos.reject(
      this.actor(request),
      videoIdSchema.parse(videoId),
      parseRejectionReason(body),
      this.context(request),
    );
  }

  @RequireStepUp()
  @Post(':videoId/takedown')
  @HttpCode(HttpStatus.OK)
  async takedown(
    @Param('videoId') videoId: string,
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<VideoView> {
    return this.videos.takedown(
      this.actor(request),
      videoIdSchema.parse(videoId),
      parseTakedownReason(body),
      this.context(request),
    );
  }

  private actor(request: AuthenticatedRequest): PolicySubject {
    const principal = request.auth;

    if (principal === undefined) throw new ForbiddenException();

    return { id: principal.userId, role: principal.role };
  }

  private context(request: AuthenticatedRequest): AccessPolicyContext {
    return { requestId: getRequestId(request), ip: request.ip ?? null };
  }
}
