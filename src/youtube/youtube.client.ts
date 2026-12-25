import { Injectable } from '@nestjs/common';
import { YOUTUBE_VIDEO_ID_PATTERN } from '../live/live.dto';
import { YOUTUBE_CHANNEL_ID_PATTERN, type YoutubeChannelTarget } from './youtube.dto';
import { YOUTUBE_FEED_MAX_ENTRIES, YOUTUBE_FETCH_TIMEOUT_MS } from './youtube-limits';

/**
 * Every call the API makes to YouTube (stage 29).
 *
 * YouTube is read through the addresses a browser loads, so no API key and no
 * Google Cloud project is needed:
 *
 * - the channel page carries the `UC…` id (`"externalId":"UC…"`), which is how
 *   a handle becomes an id and stays one after the handle is renamed;
 * - the channel's public feed (`/feeds/videos.xml?channel_id=`) lists the
 *   fifteen newest uploads as Atom with title, day and description;
 * - the channel's "live" tab of the public web client answers whether the
 *   channel is on air right now and, when it is, which video it is.
 *
 * Only the three parsed shapes leave this file: the service never sees HTML.
 */

/** DI token so the network client can be swapped in tests. */
export const YOUTUBE_CLIENT = Symbol('YOUTUBE_CLIENT');

export const YOUTUBE_WEB_ORIGIN = 'https://www.youtube.com';

/**
 * The channel's "live" endpoint of the public web client, the same address the
 * browser page posts to. No API key is sent: the browse endpoint answers the
 * public channel tabs without one, which is what keeps this file free of any
 * credential a scanner could mistake for a leaked one. The client version is
 * the one whose "live" tab still answers with a plain, greppable body.
 */
const INNERTUBE_BROWSE_URL = `${YOUTUBE_WEB_ORIGIN}/youtubei/v1/browse?prettyPrint=false`;
const INNERTUBE_CLIENT_VERSION = '2.20230101.00.00';

/** A browser user agent: YouTube serves the full page to a browser, not a bot. */
const YOUTUBE_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/**
 * The channel's live tab, as the web client names it: protobuf `{ 2: "live" }`,
 * base64 `EgRsaXZl`. The same constant the browser sends when the owner opens
 * `youtube.com/@handle/live`.
 */
const LIVE_TAB_PARAMS = 'EgRsaXZl';

/**
 * The two marks a live channel page carries: the red badge on the channel
 * avatar and the label that goes with it. A channel that is not on air carries
 * neither - checked against a channel that was live while this was written and
 * against one that was not.
 */
const LIVE_BADGE_MARKER = '"liveBadgeText":"LIVE"';
const LIVE_LABEL_MARKER = 'Tap to watch live';

/** The channel does not exist, or the handle is not a channel. */
export class YoutubeChannelNotFoundError extends Error {
  constructor() {
    super('youtube channel not found');
    this.name = 'YoutubeChannelNotFoundError';
  }
}

/** YouTube did not answer, or answered something that is not the page. */
export class YoutubeUnreachableError extends Error {
  constructor() {
    super('youtube unreachable');
    this.name = 'YoutubeUnreachableError';
  }
}

/** The channel a handle or an id resolved to. */
export interface ResolvedYoutubeChannel {
  readonly channelId: string;
  /** The canonical handle the page carries, when it carries one. */
  readonly handle: string | null;
}

/** One upload of the channel's feed. */
export interface YoutubeUpload {
  readonly videoId: string;
  readonly title: string;
  /** The description as YouTube sends it; `null` when the video has none. */
  readonly description: string | null;
  readonly publishedAt: Date;
}

/** Whether the channel is on air right now, and with which video. */
export interface YoutubeLiveState {
  readonly live: boolean;
  /** The live video, or `null` when it is live but the id could not be read. */
  readonly videoId: string | null;
}

export interface YoutubeClient {
  /** Turns a handle or a channel id into the channel, or throws NotFound. */
  resolveChannel(target: YoutubeChannelTarget): Promise<ResolvedYoutubeChannel>;

  /** The channel's newest uploads, newest first, at most fifteen. */
  listUploads(channelId: string): Promise<YoutubeUpload[]>;

  /** Whether the channel is live right now. */
  readLive(channelId: string): Promise<YoutubeLiveState>;
}

const CHANNEL_ID_IN_PAGE = /"externalId":"(UC[A-Za-z0-9_-]{22})"/;
const CHANNEL_ID_PATH = /\/channel\/(UC[A-Za-z0-9_-]{22})/;
const HANDLE_IN_PAGE = /"canonicalBaseUrl":"\/@([A-Za-z0-9][A-Za-z0-9._-]{2,99})"/;
const LIVE_VIDEO_IN_PAGE = /i\.ytimg\.com\/vi\/([A-Za-z0-9_-]{11})\//;

/** The channel a page describes, or `null` when the page is not a channel. */
export function parseChannelPage(html: string): ResolvedYoutubeChannel | null {
  const channelId = CHANNEL_ID_IN_PAGE.exec(html)?.[1] ?? CHANNEL_ID_PATH.exec(html)?.[1];

  if (channelId === undefined || !YOUTUBE_CHANNEL_ID_PATTERN.test(channelId)) return null;

  return { channelId, handle: HANDLE_IN_PAGE.exec(html)?.[1] ?? null };
}

/** XML text as plain text: CDATA as it is, entities decoded once. */
function decodeXmlText(value: string): string {
  const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(value);

  if (cdata !== null) return cdata[1] ?? '';

  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_match, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_match, digits: string) =>
      String.fromCodePoint(Number.parseInt(digits, 10)),
    )
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function feedField(entry: string, tag: string): string | null {
  const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(entry);

  return match === null ? null : decodeXmlText(match[1] ?? '').trim();
}

/**
 * The uploads a channel feed describes.
 *
 * An entry without a video id, a title or a real day is dropped instead of
 * failing the whole read: one malformed entry must not close the archive. The
 * order YouTube sent (newest first) is kept, and a repeated id is read once.
 */
export function parseVideoFeed(xml: string): YoutubeUpload[] {
  const uploads: YoutubeUpload[] = [];
  const seen = new Set<string>();

  for (const raw of xml.split('<entry>').slice(1)) {
    if (uploads.length >= YOUTUBE_FEED_MAX_ENTRIES) break;

    const entry = raw.split('</entry>')[0] ?? '';
    const videoId = feedField(entry, 'yt:videoId');
    const title = feedField(entry, 'title');
    const published = feedField(entry, 'published');

    if (videoId === null || !YOUTUBE_VIDEO_ID_PATTERN.test(videoId)) continue;
    if (title === null || title === '' || published === null) continue;
    if (seen.has(videoId)) continue;

    const publishedAt = new Date(published);

    if (Number.isNaN(publishedAt.getTime())) continue;

    seen.add(videoId);

    const description = feedField(entry, 'media:description');

    uploads.push({
      videoId,
      title,
      description: description === null || description === '' ? null : description,
      publishedAt,
    });
  }

  return uploads;
}

/**
 * Whether the channel's live tab says it is on air.
 *
 * Both marks have to be there: the badge alone also appears on the channel's
 * own past live streams, the label alone on the "streams" link. Only a channel
 * that is live right now carries the pair.
 */
export function parseLiveTab(body: string): YoutubeLiveState {
  if (!body.includes(LIVE_BADGE_MARKER) || !body.includes(LIVE_LABEL_MARKER)) {
    return { live: false, videoId: null };
  }

  return { live: true, videoId: LIVE_VIDEO_IN_PAGE.exec(body)?.[1] ?? null };
}

@Injectable()
export class HttpYoutubeClient implements YoutubeClient {
  async resolveChannel(target: YoutubeChannelTarget): Promise<ResolvedYoutubeChannel> {
    const address =
      target.kind === 'handle'
        ? `${YOUTUBE_WEB_ORIGIN}/@${encodeURIComponent(target.handle)}`
        : `${YOUTUBE_WEB_ORIGIN}/channel/${target.channelId}`;
    const html = await this.getText(address);

    if (html.includes('Before you continue to YouTube')) throw new YoutubeUnreachableError();

    const page = parseChannelPage(html);

    if (page === null) throw new YoutubeChannelNotFoundError();

    return {
      channelId: page.channelId,
      handle: page.handle ?? (target.kind === 'handle' ? target.handle : null),
    };
  }

  async listUploads(channelId: string): Promise<YoutubeUpload[]> {
    const xml = await this.getText(
      `${YOUTUBE_WEB_ORIGIN}/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`,
    );

    return parseVideoFeed(xml);
  }

  async readLive(channelId: string): Promise<YoutubeLiveState> {
    const body = await this.getText(INNERTUBE_BROWSE_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'WEB',
            clientVersion: INNERTUBE_CLIENT_VERSION,
            hl: 'en',
            gl: 'US',
          },
        },
        browseId: channelId,
        params: LIVE_TAB_PARAMS,
      }),
    });

    return parseLiveTab(body);
  }

  /** One GET/POST with the browser headers and the short timeout. */
  private async getText(address: string, init: RequestInit = {}): Promise<string> {
    const request: RequestInit = {
      ...init,
      headers: {
        'user-agent': YOUTUBE_USER_AGENT,
        'accept-language': 'en-US,en;q=0.9',
        ...init.headers,
      },
      // A renamed handle is answered with a redirect to the canonical address;
      // following it is what makes the old link keep working.
      redirect: 'follow',
      signal: AbortSignal.timeout(YOUTUBE_FETCH_TIMEOUT_MS),
    };

    try {
      const response = await fetch(address, request);

      if (response.status === 404) throw new YoutubeChannelNotFoundError();
      if (!response.ok) throw new YoutubeUnreachableError();

      return await response.text();
    } catch (error) {
      if (error instanceof YoutubeChannelNotFoundError) throw error;
      if (error instanceof YoutubeUnreachableError) throw error;

      throw new YoutubeUnreachableError();
    }
  }
}
