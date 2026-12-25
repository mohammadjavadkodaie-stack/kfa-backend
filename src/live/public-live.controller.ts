import { Controller, Get, Optional, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../common/decorators/public.decorator';
import type { ErrorResponseBody } from '../common/errors/error-response';
import { refuseWhenOverLimit } from '../documents/view/view-link-limits';
import { RateLimitService } from '../rate-limit/rate-limit.service';
import { YoutubeService, type YoutubePublicLive } from '../youtube/youtube.service';
import {
  PUBLIC_LIVE_CACHE_SECONDS,
  PUBLIC_LIVE_LIMITS,
  PUBLIC_LIVE_RATE_LIMIT_SCOPE,
} from './live-limits';
import { LiveService } from './live.service';

/**
 * What the public page is allowed to know.
 *
 * `live` says whether to show a player and `videoId` which video when the id is
 * known - the panel's switch always knows it, the channel's own live stream
 * usually does. `source` says who is on air: `manual` is the switch in the
 * panel, `channel` is the connected YouTube channel going live on its own, and
 * `null` means nobody. `channelId` and `channelUrl` describe the connected
 * channel whenever there is one, live or not, so the page can link to it and
 * build the channel's live player if the id of the stream was not readable.
 */
export interface PublicLiveView {
  readonly live: boolean;
  readonly videoId: string | null;
  readonly source: 'manual' | 'channel' | null;
  readonly channelId: string | null;
  readonly channelUrl: string | null;
}

/**
 * The unauthenticated broadcast state:
 *
 * - `GET /public/live` returns `{ live, videoId }`.
 *
 * It is `@Public()` explicitly because the guard's default is deny. The caller
 * has no identity, so the read spends a per-address budget, and a short public
 * lifetime lets a proxy absorb a crowd while a switch still lands quickly.
 * Nothing here says who is broadcasting beyond the id itself: the page builds
 * the player from it.
 *
 * Since stage 29 the answer also covers the connected YouTube channel: when the
 * panel's switch is off but the channel is live right now, the page is live with
 * the channel's stream. The switch still wins when it is on, so an admin can
 * always point the page at one particular video.
 */
@Controller('public/live')
export class PublicLiveController {
  constructor(
    private readonly live: LiveService,
    private readonly rateLimit: RateLimitService,
    @Optional() private readonly youtube?: YoutubeService,
  ) {}

  @Public()
  @Get()
  async read(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PublicLiveView | ErrorResponseBody> {
    const refusal = await refuseWhenOverLimit(
      this.rateLimit,
      PUBLIC_LIVE_RATE_LIMIT_SCOPE,
      PUBLIC_LIVE_LIMITS,
      request.ip ?? request.socket?.remoteAddress ?? 'unknown',
      request,
      response,
    );

    if (refusal !== null) return refusal;

    // Set only after the limiter agreed: a 429 must never become cacheable.
    response.setHeader('Cache-Control', `public, max-age=${PUBLIC_LIVE_CACHE_SECONDS}`);
    response.setHeader('X-Content-Type-Options', 'nosniff');

    const [manual, channel] = await Promise.all([
      this.live.publicState(),
      this.youtube === undefined ? Promise.resolve(null) : this.youtube.publicLive(),
    ]);

    return composeLiveView(manual, channel);
  }
}

/**
 * The switch and the channel, folded into the one answer.
 *
 * The switch is asked first because a hand-picked broadcast must win over the
 * automatic one: when the panel says "on air with this video", that is what the
 * page shows, even if the channel is also live with something else.
 */
export function composeLiveView(
  manual: { readonly live: boolean; readonly videoId: string | null },
  channel: YoutubePublicLive | null,
): PublicLiveView {
  const channelId = channel?.channelId ?? null;
  const channelUrl = channel?.channelUrl ?? null;

  if (manual.live && manual.videoId !== null) {
    return { live: true, videoId: manual.videoId, source: 'manual', channelId, channelUrl };
  }

  if (channel !== null && channel.live) {
    return {
      live: true,
      videoId: channel.videoId,
      source: 'channel',
      channelId: channel.channelId,
      channelUrl: channel.channelUrl,
    };
  }

  return { live: false, videoId: null, source: null, channelId, channelUrl };
}
