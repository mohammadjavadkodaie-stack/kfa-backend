import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

/**
 * The wire gate of the broadcast switch.
 *
 * The panel sends whatever the admin pasted: the bare eleven character id, a
 * `youtube.com/watch?v=…` link, a `youtu.be/…` link or a `/live/`, `/embed/` or
 * `/shorts/` link. Only the id is stored, so a link to another site, a playlist,
 * a channel or a timestamped query string can never reach the page.
 */

/** Eleven URL-safe characters: the shape of a YouTube video id, and nothing else. */
export const YOUTUBE_VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

/** The only hosts a pasted link may name (with and without `www`). */
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

/** Path prefixes that carry the id in the segment right after them. */
const ID_SEGMENTS = new Set(['embed', 'live', 'shorts', 'v', 'e']);

/**
 * The id inside a pasted value, or `null` when it is not a YouTube video at all.
 *
 * A bare id is accepted as it is. A link is parsed - not matched with a pattern -
 * so a look-alike host such as `youtube.com.example.net` is refused, and the
 * protocol has to be http(s); nothing else is a link a person could have copied.
 */
export function parseYoutubeVideoId(value: string): string | null {
  const text = value.trim();

  if (YOUTUBE_VIDEO_ID_PATTERN.test(text)) return text;

  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;

  const host = url.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) return null;

  const segments = url.pathname.split('/').filter((part) => part !== '');
  const first = segments[0];
  let candidate: string | undefined;

  if (host.endsWith('youtu.be')) {
    // youtu.be/<id>
    candidate = first;
  } else if (first !== undefined && ID_SEGMENTS.has(first)) {
    // youtube.com/(embed|live|shorts|v|e)/<id>
    candidate = segments[1];
  }

  // youtube.com/watch?v=<id>, also behind a `www.` or `m.` host.
  candidate ??= url.searchParams.get('v') ?? undefined;

  return candidate !== undefined && YOUTUBE_VIDEO_ID_PATTERN.test(candidate)
    ? candidate
    : null;
}

/** Both keys are declared and no other key is allowed. */
export const liveUpdateSchema = z.strictObject({
  enabled: z.boolean(),
  /** The pasted value, already trimmed; `null`/empty means "forget the id". */
  videoId: z.string().trim().min(1).max(2048).nullable(),
});

/** What the switch route carries once the gate has parsed it. */
export interface LiveUpdateInput {
  readonly enabled: boolean;
  readonly videoId: string | null;
}

/**
 * Parses one update. Turning the broadcast on without a usable id is a 400: an
 * empty player on a live page is worse than a refused click.
 */
export function parseLiveUpdate(body: unknown): LiveUpdateInput {
  const parsed = liveUpdateSchema.safeParse(body ?? {});

  if (!parsed.success) throw new BadRequestException();

  const raw = parsed.data.videoId ?? '';

  if (raw === '') {
    if (parsed.data.enabled) throw new BadRequestException();

    return { enabled: false, videoId: null };
  }

  const videoId = parseYoutubeVideoId(raw);

  if (videoId === null) throw new BadRequestException();

  return { enabled: parsed.data.enabled, videoId };
}
