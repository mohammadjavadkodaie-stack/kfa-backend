import {
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  Res,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Response } from 'express';
import type { AuthenticatedRequest } from '../../auth/guards/auth.guard';
import type { AccessPolicyContext } from '../../auth/policy/access-policy.service';
import type { PolicySubject } from '../../auth/policy/access-policy';
import { Roles } from '../../auth/decorators/roles.decorator';
import { Role } from '../../auth/roles';
import { writeTooManyRequests, type ErrorResponseBody } from '../../common/errors/error-response';
import { getRequestId } from '../../common/middleware/request-id.middleware';
import { RateLimitService } from '../../rate-limit/rate-limit.service';
import { VideoProcessingError } from './ffmpeg/video-processor';
import { MAX_VIDEO_BYTES } from './media.constants';
import { parseClaimedVideoType, parseVideoUploadQuery } from './video.dto';
import {
  VideosService,
  looksLikeVideo,
  type PlaybackLinks,
  type VideoView,
} from './videos.service';
import { z } from 'zod';

/** The route that takes a clip as its body; `configureApp` binds the parser here. */
export const VIDEO_UPLOAD_PATH = '/athlete/profile/videos';

/** The two containers the raw parser reads; nothing else is buffered. */
export const VIDEO_UPLOAD_MEDIA_TYPES = ['video/mp4', 'video/webm'] as const;

export const VIDEO_UPLOAD_RATE_LIMIT_SCOPE = 'athlete-video-upload';
export const VIDEO_READ_RATE_LIMIT_SCOPE = 'athlete-video-read';

/** Ten MiB of parser budget per second is plenty; the length cap is the real gate. */
export const VIDEO_UPLOAD_LIMITS = [
  { limit: 2, windowSeconds: 60 },
  { limit: 8, windowSeconds: 3_600 },
] as const;

export const VIDEO_READ_LIMITS = [{ limit: 60, windowSeconds: 60 }] as const;

const videoIdSchema = z.uuid();

/**
 * The athlete's own clips: upload, list, withdraw and preview.
 *
 * The body is the file itself (raw bytes, never multipart), the caption is the
 * only query parameter, and the profile is resolved from the verified principal.
 * A pending clip can be previewed by its owner through a signed link, which is
 * the only way its bytes ever leave the server before approval.
 */
@Controller('athlete/profile/videos')
@Roles(Role.ATHLETE)
export class VideosController {
  constructor(
    private readonly videos: VideosService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async upload(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<VideoView | ErrorResponseBody> {
    const actor = this.actor(request);
    const contentType = parseClaimedVideoType(request.headers['content-type']);
    const bytes = this.body(request);
    const { caption } = parseVideoUploadQuery(request.query);

    const refusal = await this.refuse(
      VIDEO_UPLOAD_RATE_LIMIT_SCOPE,
      VIDEO_UPLOAD_LIMITS,
      actor.id,
      request,
      response,
    );

    if (refusal !== null) return refusal;

    // The container is decided from the bytes; the header only has to agree.
    if (!looksLikeVideo(bytes, contentType)) throw new UnprocessableEntityException();

    try {
      const view = await this.videos.upload(
        actor,
        { bytes, contentType, caption },
        this.context(request),
      );

      response.setHeader('Location', `${VIDEO_UPLOAD_PATH}/${view.id}`);

      return view;
    } catch (error) {
      if (error instanceof VideoProcessingError) throw new UnprocessableEntityException();

      throw error;
    }
  }

  @Get()
  async list(@Req() request: AuthenticatedRequest): Promise<{ videos: VideoView[] }> {
    return this.videos.listMine(this.actor(request));
  }

  @Delete(':videoId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('videoId') videoId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    const id = videoIdSchema.safeParse(videoId);

    if (!id.success) return;

    await this.videos.deleteOwn(this.actor(request), id.data, this.context(request));
  }

  /** A playback link for the owner's own clip, whatever its review status. */
  @Post(':videoId/play')
  @HttpCode(HttpStatus.CREATED)
  async play(
    @Param('videoId') videoId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<PlaybackLinks> {
    const id = videoIdSchema.parse(videoId);

    return this.videos.ownerLinks(this.actor(request), id);
  }

  private actor(request: AuthenticatedRequest): PolicySubject {
    const principal = request.auth;

    if (principal === undefined) throw new ForbiddenException();

    return { id: principal.userId, role: principal.role };
  }

  private context(request: AuthenticatedRequest): AccessPolicyContext {
    return { requestId: getRequestId(request), ip: request.ip ?? null };
  }

  private body(request: AuthenticatedRequest): Buffer {
    const body: unknown = request.body;

    if (!Buffer.isBuffer(body) || body.length === 0 || body.length > MAX_VIDEO_BYTES) {
      throw new UnprocessableEntityException();
    }

    return body;
  }

  private async refuse(
    scope: string,
    limits: readonly { readonly limit: number; readonly windowSeconds: number }[],
    userId: string,
    request: AuthenticatedRequest,
    response: Response,
  ): Promise<ErrorResponseBody | null> {
    for (const limit of limits) {
      const decision = await this.rateLimit.consume({ scope, identifier: userId, ...limit });

      if (!decision.allowed)
        return writeTooManyRequests(response, request, decision.retryAfterSeconds);
    }

    return null;
  }
}
