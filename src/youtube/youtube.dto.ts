import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

/**
 * The wire gate of the YouTube channel routes (stage 29).
 *
 * The panel sends whatever the owner copied from YouTube: the handle alone
 * (`KFAFightArena`), the handle with its `@`, a `youtube.com/@handle` link, a
 * `youtube.com/channel/UC…` link or the bare `UC…` id. Only the two shapes the
 * server can use are returned - a handle to resolve, or an id that is already
 * one - so a link to another site can never reach the channel row.
 */

/** The shape of a channel id: `UC` and twenty-two URL-safe characters. */
export const YOUTUBE_CHANNEL_ID_PATTERN = /^UC[A-Za-z0-9_-]{22}$/;

/**
 * The shape of a handle without its `@`: letters, digits, dots, dashes and
 * underscores, starting with a letter or digit. Handles are 3-30 characters on
 * YouTube; the ceiling is wider so a longer name is refused by YouTube itself
 * with a plain 400 rather than by this pattern.
 */
export const YOUTUBE_HANDLE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{2,99}$/;

/** The longest value the panel may send, a full channel link included. */
export const MAX_YOUTUBE_CHANNEL_INPUT_LENGTH = 300;

/** The only hosts a pasted channel link may name (with and without `www`). */
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
]);

/** What the server does with the pasted value, once it is parsed. */
export type YoutubeChannelTarget =
  | { readonly kind: 'handle'; readonly handle: string }
  | { readonly kind: 'id'; readonly channelId: string };

function handleTarget(raw: string): YoutubeChannelTarget | null {
  const handle = raw.startsWith('@') ? raw.slice(1) : raw;

  return YOUTUBE_HANDLE_PATTERN.test(handle) ? { kind: 'handle', handle } : null;
}

/**
 * The channel inside a pasted value, or `null` when it is not a YouTube channel.
 *
 * A bare value is read as a handle (or an id) as it is. A link is parsed - not
 * matched with a pattern - so a look-alike host such as `youtube.com.example.net`
 * is refused, and the protocol has to be http(s).
 */
export function parseYoutubeChannelTarget(value: string): YoutubeChannelTarget | null {
  const text = value.trim();

  if (text.length === 0 || text.length > MAX_YOUTUBE_CHANNEL_INPUT_LENGTH) return null;

  if (YOUTUBE_CHANNEL_ID_PATTERN.test(text)) return { kind: 'id', channelId: text };

  // No slash and no colon: the owner typed a handle, with or without its `@`.
  if (!text.includes('/') && !text.includes(':')) return handleTarget(text);

  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (!YOUTUBE_HOSTS.has(url.hostname.toLowerCase())) return null;

  const segments = url.pathname.split('/').filter((part) => part !== '');
  const first = segments[0] ?? '';

  if (first.startsWith('@')) return handleTarget(first);

  if (first === 'channel') {
    const candidate = segments[1] ?? '';

    return YOUTUBE_CHANNEL_ID_PATTERN.test(candidate) ? { kind: 'id', channelId: candidate } : null;
  }

  // The two legacy shapes (`/c/name`, `/user/name`) both carry a name; YouTube
  // resolves either one, so the name is kept as the handle to ask with.
  if (first === 'c' || first === 'user') return handleTarget(segments[1] ?? '');

  return null;
}

/** `PUT /admin/youtube`: one key, the pasted channel, and nothing else. */
export const youtubeChannelSchema = z.strictObject({
  channel: z.string().trim().min(1).max(MAX_YOUTUBE_CHANNEL_INPUT_LENGTH),
});

/** The route's input once the gate has parsed it; a typo is the generic 400. */
export function parseYoutubeChannel(body: unknown): YoutubeChannelTarget {
  const parsed = youtubeChannelSchema.safeParse(body ?? {});

  if (!parsed.success) throw new BadRequestException();

  const target = parseYoutubeChannelTarget(parsed.data.channel);

  if (target === null) throw new BadRequestException();

  return target;
}
