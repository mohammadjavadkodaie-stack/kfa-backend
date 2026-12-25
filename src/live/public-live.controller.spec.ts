import type { Request, Response } from 'express';
import type { RateLimitService } from '../rate-limit/rate-limit.service';
import type { YoutubePublicLive, YoutubeService } from '../youtube/youtube.service';
import { PUBLIC_LIVE_CACHE_SECONDS } from './live-limits';
import type { LiveService, PublicLiveSwitch } from './live.service';
import { PublicLiveController } from './public-live.controller';

const ID = 'dQw4w9WgXcQ';
const REQUEST = { ip: '198.51.100.7', id: 'req-9' } as unknown as Request;
const CHANNEL_ID = 'UCLLxN3B9zZoYy2d0KcNpARg';
const CHANNEL_URL = 'https://www.youtube.com/@KFAFightArena';

const IDLE_CHANNEL: YoutubePublicLive = {
  channelId: CHANNEL_ID,
  channelUrl: CHANNEL_URL,
  live: false,
  videoId: null,
};

function build(
  options: {
    allowed?: boolean;
    state?: PublicLiveSwitch;
    channel?: YoutubePublicLive | null;
  } = {},
) {
  const state = options.state ?? { live: true, videoId: ID };
  const publicState = jest.fn().mockResolvedValue(state);
  const publicLive = jest.fn().mockResolvedValue(options.channel ?? null);
  const consume = jest
    .fn()
    .mockResolvedValue(
      options.allowed === false
        ? { allowed: false, retryAfterSeconds: 12 }
        : { allowed: true, remaining: 5 },
    );
  const headers: Record<string, string> = {};
  const response = {
    setHeader: (name: string, value: string) => {
      headers[name] = value;
    },
    status: jest.fn(),
  } as unknown as Response;
  const withChannel = new PublicLiveController(
    { publicState } as unknown as LiveService,
    { consume } as unknown as RateLimitService,
    { publicLive } as unknown as YoutubeService,
  );
  const withoutChannel = new PublicLiveController(
    { publicState } as unknown as LiveService,
    { consume } as unknown as RateLimitService,
  );

  return {
    controller: withChannel,
    withoutChannel,
    publicState,
    publicLive,
    consume,
    headers,
    response,
  };
}

describe('PublicLiveController', () => {
  it('answers the state and marks the answer shortly cacheable', async () => {
    const x = build();

    await expect(x.controller.read(REQUEST, x.response)).resolves.toEqual({
      live: true,
      videoId: ID,
      source: 'manual',
      channelId: null,
      channelUrl: null,
    });
    expect(x.headers['Cache-Control']).toBe(`public, max-age=${PUBLIC_LIVE_CACHE_SECONDS}`);
    expect(x.headers['X-Content-Type-Options']).toBe('nosniff');
  });

  it('shows the channel stream when the switch is off and the channel is on air', async () => {
    const x = build({
      state: { live: false, videoId: null },
      channel: { ...IDLE_CHANNEL, live: true, videoId: ID },
    });

    await expect(x.controller.read(REQUEST, x.response)).resolves.toEqual({
      live: true,
      videoId: ID,
      source: 'channel',
      channelId: CHANNEL_ID,
      channelUrl: CHANNEL_URL,
    });
  });

  it('keeps the channel live even when the stream id could not be read', async () => {
    const x = build({
      state: { live: false, videoId: null },
      channel: { ...IDLE_CHANNEL, live: true, videoId: null },
    });

    await expect(x.controller.read(REQUEST, x.response)).resolves.toEqual({
      live: true,
      videoId: null,
      source: 'channel',
      channelId: CHANNEL_ID,
      channelUrl: CHANNEL_URL,
    });
  });

  it('lets a hand-picked broadcast win over the channel, and still names the channel', async () => {
    const x = build({
      state: { live: true, videoId: ID },
      channel: { ...IDLE_CHANNEL, live: true, videoId: 'aaaaaaaaaaa' },
    });

    await expect(x.controller.read(REQUEST, x.response)).resolves.toEqual({
      live: true,
      videoId: ID,
      source: 'manual',
      channelId: CHANNEL_ID,
      channelUrl: CHANNEL_URL,
    });
  });

  it('is off with the channel named when neither the switch nor the channel is live', async () => {
    const x = build({ state: { live: false, videoId: null }, channel: IDLE_CHANNEL });

    await expect(x.controller.read(REQUEST, x.response)).resolves.toEqual({
      live: false,
      videoId: null,
      source: null,
      channelId: CHANNEL_ID,
      channelUrl: CHANNEL_URL,
    });
  });

  it('answers the switch alone when no channel service is wired', async () => {
    const x = build({ state: { live: false, videoId: null } });

    await expect(x.withoutChannel.read(REQUEST, x.response)).resolves.toEqual({
      live: false,
      videoId: null,
      source: null,
      channelId: null,
      channelUrl: null,
    });
  });

  it('spends the per-address budget before it answers', async () => {
    const x = build();

    await x.controller.read(REQUEST, x.response);

    expect(x.consume).toHaveBeenCalledWith({
      scope: 'public-live',
      identifier: '198.51.100.7',
      limit: 60,
      windowSeconds: 60,
    });
    // Two windows in a row: the minute budget first, then the hourly cap.
    expect(x.consume).toHaveBeenCalledTimes(2);
  });

  it('answers 429 without touching the store and without a cache header', async () => {
    const x = build({ allowed: false });

    await expect(x.controller.read(REQUEST, x.response)).resolves.toMatchObject({
      statusCode: 429,
    });
    expect(x.publicState).not.toHaveBeenCalled();
    expect(x.headers['Cache-Control']).toBeUndefined();
    expect(x.headers['Retry-After']).toBe('12');
  });
});
