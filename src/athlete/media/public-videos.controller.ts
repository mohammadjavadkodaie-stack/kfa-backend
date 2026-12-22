import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHmac } from 'node:crypto';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { Public } from '../../common/decorators/public.decorator';
import type { ErrorResponseBody } from '../../common/errors/error-response';
import { RateLimitService } from '../../rate-limit/rate-limit.service';
import { refuseWhenOverLimit } from '../../documents/view/view-link-limits';
import { parsePageQuery } from './video.dto';
import {
  VideosService,
  type CommentView,
  type PlaybackLinks,
  type PublicVideoView,
  type StreamedAsset,
} from './videos.service';

const PUBLIC_LIST_SCOPE = 'public-video-list';
const PUBLIC_PLAY_SCOPE = 'public-video-play';
const PUBLIC_FILE_SCOPE = 'public-video-file';
const PUBLIC_VIEW_SCOPE = 'public-video-view';

const LIST_LIMITS = [{ limit: 60, windowSeconds: 60 }] as const;
const PLAY_LIMITS = [{ limit: 60, windowSeconds: 60 }] as const;
const FILE_LIMITS = [{ limit: 240, windowSeconds: 60 }] as const;
const VIEW_LIMITS = [{ limit: 30, windowSeconds: 60 }] as const;

const profileIdSchema = z.uuid();
const videoIdSchema = z.uuid();

/**
 * The public video surface: the athlete page's clip list, playback links, the
 * stream itself, comments, likes and the unique-view counter.
 *
 * Every route is `@Public()` explicitly and spends a per-address budget. Only an
 * APPROVED clip is ever visible here, and the playback link is the only way to
 * the bytes: a signed path that names one clip and one asset.
 */
@Controller('public')
export class PublicVideosController {
  private readonly secret: string | undefined;

  constructor(
    private readonly videos: VideosService,
    private readonly rateLimit: RateLimitService,
    @Inject(ENV) env: Pick<Env, 'DOCUMENT_VIEW_TOKEN_SECRET'>,
  ) {
    this.secret = env.DOCUMENT_VIEW_TOKEN_SECRET;
  }

  @Public()
  @Get('athlete-profiles/:athleteProfileId/videos')
  async list(
    @Param('athleteProfileId') athleteProfileId: string,
    @Query() query: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ videos: PublicVideoView[]; nextCursor: string | null } | ErrorResponseBody> {
    const profile = profileIdSchema.parse(athleteProfileId);
    const { cursor } = parsePageQuery(query);
    const refusal = await this.refuse(LIST_LIMITS, PUBLIC_LIST_SCOPE, request, response);

    if (refusal !== null) return refusal;

    response.setHeader('Cache-Control', 'no-store');

    return this.videos.listPublic(profile, cursor);
  }

  /** A ten-minute signed pair of links; a pending or removed clip answers 404. */
  @Public()
  @Post('videos/:videoId/play')
  @HttpCode(HttpStatus.CREATED)
  async play(
    @Param('videoId') videoId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PlaybackLinks | ErrorResponseBody> {
    const id = videoIdSchema.parse(videoId);
    const refusal = await this.refuse(PLAY_LIMITS, PUBLIC_PLAY_SCOPE, request, response);

    if (refusal !== null) return refusal;

    response.setHeader('Cache-Control', 'no-store');

    return this.videos.publicLinks(id);
  }

  /**
   * The bytes behind a link, with one `Range` header honoured so a player can
   * start early and seek. The token is the only credential, which is why the
   * route is public and why its life is short.
   */
  @Public()
  @Get('videos/file/:token')
  async file(
    @Param('token') token: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    this.harden(response);

    const refusal = await this.refuse(FILE_LIMITS, PUBLIC_FILE_SCOPE, request, response);

    if (refusal !== null) {
      response.json(refusal);
      return;
    }

    const asset = await this.videos.stream(token, request.headers.range);

    this.send(response, asset);
  }

  /** One unique view per visitor key; a repeat answers the same count. */
  @Public()
  @Post('videos/:videoId/view')
  @HttpCode(HttpStatus.OK)
  async view(
    @Param('videoId') videoId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ viewCount: number } | ErrorResponseBody> {
    const id = videoIdSchema.parse(videoId);
    const refusal = await this.refuse(VIEW_LIMITS, PUBLIC_VIEW_SCOPE, request, response);

    if (refusal !== null) return refusal;

    return this.videos.recordView(id, this.viewerKey(request));
  }

  @Public()
  @Get('videos/:videoId/comments')
  async comments(
    @Param('videoId') videoId: string,
    @Query() query: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<
    { comments: CommentView[]; count: number; nextCursor: string | null } | ErrorResponseBody
  > {
    const id = videoIdSchema.parse(videoId);
    const { cursor } = parsePageQuery(query);
    const refusal = await this.refuse(LIST_LIMITS, PUBLIC_LIST_SCOPE, request, response);

    if (refusal !== null) return refusal;

    response.setHeader('Cache-Control', 'no-store');

    return this.videos.listComments(id, cursor);
  }

  @Public()
  @Get('videos/:videoId/likes')
  async likes(
    @Param('videoId') videoId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ liked: boolean; count: number } | ErrorResponseBody> {
    const id = videoIdSchema.parse(videoId);
    const refusal = await this.refuse(LIST_LIMITS, PUBLIC_LIST_SCOPE, request, response);

    if (refusal !== null) return refusal;

    return this.videos.likeState(null, id);
  }

  private harden(response: Response): void {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Pragma', 'no-cache');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Disposition', 'inline');
    response.setHeader('Accept-Ranges', 'bytes');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  }

  private send(response: Response, asset: StreamedAsset): void {
    response.setHeader('Content-Type', asset.contentType);

    if (asset.range === null) {
      response.setHeader('Content-Length', String(asset.totalBytes));
      response.status(HttpStatus.OK).end(asset.bytes);
      return;
    }

    response.status(HttpStatus.PARTIAL_CONTENT);
    response.setHeader('Content-Length', String(asset.bytes.length));
    response.setHeader(
      'Content-Range',
      `bytes ${asset.range.start}-${asset.range.end}/${asset.totalBytes}`,
    );
    response.end(asset.bytes);
  }

  /**
   * One opaque key per visitor: an HMAC of the address and the user agent, so the
   * table holds no address and no id, and the same visitor is counted once.
   */
  private viewerKey(request: Request): string {
    if (this.secret === undefined) throw new ServiceUnavailableException();

    const address = request.ip ?? request.socket?.remoteAddress ?? 'unknown';
    const agent = request.headers['user-agent'] ?? 'unknown';

    return createHmac('sha256', this.secret)
      .update(`${address}\n${String(agent)}`, 'utf8')
      .digest('hex');
  }

  private refuse(
    limits: readonly { readonly limit: number; readonly windowSeconds: number }[],
    scope: string,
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
}
