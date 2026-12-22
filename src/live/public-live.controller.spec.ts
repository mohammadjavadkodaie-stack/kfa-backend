import type { Request, Response } from 'express';
import type { RateLimitService } from '../rate-limit/rate-limit.service';
import { PUBLIC_LIVE_CACHE_SECONDS } from './live-limits';
import type { LiveService, PublicLiveView } from './live.service';
import { PublicLiveController } from './public-live.controller';

const ID = 'dQw4w9WgXcQ';
const REQUEST = { ip: '198.51.100.7', id: 'req-9' } as unknown as Request;

function build(options: { allowed?: boolean; state?: PublicLiveView } = {}) {
  const state = options.state ?? { live: true, videoId: ID };
  const publicState = jest.fn().mockResolvedValue(state);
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
  const controller = new PublicLiveController(
    { publicState } as unknown as LiveService,
    { consume } as unknown as RateLimitService,
  );

  return { controller, publicState, consume, headers, response };
}

describe('PublicLiveController', () => {
  it('answers the state and marks the answer shortly cacheable', async () => {
    const x = build();

    await expect(x.controller.read(REQUEST, x.response)).resolves.toEqual({
      live: true,
      videoId: ID,
    });
    expect(x.headers['Cache-Control']).toBe(`public, max-age=${PUBLIC_LIVE_CACHE_SECONDS}`);
    expect(x.headers['X-Content-Type-Options']).toBe('nosniff');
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
