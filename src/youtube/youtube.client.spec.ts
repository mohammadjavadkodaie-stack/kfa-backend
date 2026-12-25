import {
  HttpYoutubeClient,
  parseChannelPage,
  parseLiveTab,
  parseVideoFeed,
  YoutubeChannelNotFoundError,
  YoutubeUnreachableError,
} from './youtube.client';

/**
 * The YouTube client: the three parsers against captured shapes of the pages,
 * and the network seam against a stubbed `fetch`.
 */

const CHANNEL_ID = 'UCLLxN3B9zZoYy2d0KcNpARg';
const VIDEO_ID = '2KMTK0mmqx4';

/** The three marks the real channel page carries, cut down to their lines. */
const CHANNEL_PAGE = `<!doctype html><html><head><meta property="og:url" content="https://www.youtube.com/channel/${CHANNEL_ID}"></head><body><script>var ytInitialData = {"header":{"c4TabbedHeaderRenderer":{"channelId":"${CHANNEL_ID}","canonicalBaseUrl":"/@KFAFightArena","title":"KFA Fight Arena Official"}}};var ytInitialPlayerResponse = {"metadata":{"channelMetadataRenderer":{"externalId":"${CHANNEL_ID}","vanityChannelUrl":"http://www.youtube.com/@KFAFightArena"}}};</script></body></html>`;

/** Two uploads plus one malformed entry, shaped like the real public feed. */
const FEED = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
 <title>KFA Fight Arena Official</title>
 <entry>
  <id>yt:video:${VIDEO_ID}</id>
  <yt:videoId>${VIDEO_ID}</yt:videoId>
  <yt:channelId>${CHANNEL_ID}</yt:channelId>
  <title>Şampiyonlar Gecesi &amp; KFA Night</title>
  <published>2026-12-20T03:28:36+00:00</published>
  <media:group>
   <media:description>KFA Fight Arena &lt;canlı&gt; yayın.&#39;Gece&#39; 18:00</media:description>
  </media:group>
 </entry>
 <entry>
  <id>yt:video:not-an-id</id>
  <yt:videoId>not-an-id</yt:videoId>
  <title>Broken entry</title>
  <published>2026-12-19T10:00:00+00:00</published>
 </entry>
 <entry>
  <id>yt:video:aaaaaaaaaaa</id>
  <yt:videoId>aaaaaaaaaaa</yt:videoId>
  <title><![CDATA[KFA <b>Final</b>]]></title>
  <published>2026-12-18T10:00:00+00:00</published>
  <media:group>
   <media:description><![CDATA[Full <b>bout</b>]]></media:description>
  </media:group>
 </entry>
 <entry>
  <yt:videoId>bbbbbbbbbbb</yt:videoId>
  <title>   </title>
  <published>2026-12-17T10:00:00+00:00</published>
 </entry>
</feed>`;

describe('parseChannelPage', () => {
  it('reads the channel id and its handle off the page', () => {
    expect(parseChannelPage(CHANNEL_PAGE)).toEqual({
      channelId: CHANNEL_ID,
      handle: 'KFAFightArena',
    });
  });

  it('answers the id alone when the page has no handle', () => {
    const page = `<script>{"externalId":"${CHANNEL_ID}"}</script>`;

    expect(parseChannelPage(page)).toEqual({ channelId: CHANNEL_ID, handle: null });
  });

  it('answers null for a page that is not a channel', () => {
    for (const html of ['', '<html>Before you continue to YouTube</html>', '<html>404</html>']) {
      expect(parseChannelPage(html)).toBeNull();
    }
  });
});

describe('parseVideoFeed', () => {
  it('reads the uploads, decodes the text and drops the malformed entries', () => {
    const uploads = parseVideoFeed(FEED);

    expect(uploads).toEqual([
      {
        videoId: VIDEO_ID,
        title: 'Şampiyonlar Gecesi & KFA Night',
        description: "KFA Fight Arena <canlı> yayın.'Gece' 18:00",
        publishedAt: new Date('2026-12-20T03:28:36.000Z'),
      },
      {
        videoId: 'aaaaaaaaaaa',
        title: 'KFA <b>Final</b>',
        description: 'Full <b>bout</b>',
        publishedAt: new Date('2026-12-18T10:00:00.000Z'),
      },
    ]);
  });

  it('reads an upload without a description as one without a description', () => {
    const feed =
      '<feed><entry><yt:videoId>ccccccccccc</yt:videoId><title>No notes</title>' +
      '<published>2026-12-01T00:00:00+00:00</published><media:description></media:description></entry></feed>';

    expect(parseVideoFeed(feed)).toEqual([
      {
        videoId: 'ccccccccccc',
        title: 'No notes',
        description: null,
        publishedAt: new Date('2026-12-01T00:00:00.000Z'),
      },
    ]);
  });

  it('reads a repeated video once and stops at fifteen entries', () => {
    const entry = (id: string): string =>
      `<entry><yt:videoId>${id}</yt:videoId><title>T ${id}</title>` +
      '<published>2026-12-01T00:00:00+00:00</published></entry>';
    const ids = Array.from({ length: 20 }, (_value, index) => String(index).padStart(11, '0'));
    const feed = `<feed>${entry('duplicated0')}${entry('duplicated0')}${ids.map(entry).join('')}</feed>`;
    const uploads = parseVideoFeed(feed);

    expect(uploads).toHaveLength(15);
    expect(uploads.filter((upload) => upload.videoId === 'duplicated0')).toHaveLength(1);
  });

  it('answers an empty list for a feed with no entries', () => {
    expect(parseVideoFeed('<feed></feed>')).toEqual([]);
  });
});

describe('parseLiveTab', () => {
  const liveBody = `{"contents":{"lockupViewModel":{"contentImage":{"thumbnailViewModel":{"image":{"sources":[{"url":"https://i.ytimg.com/vi/${VIDEO_ID}/hqdefault.jpg"}]}}}}},"header":{"pageHeaderViewModel":{"image":{"decoratedAvatarViewModel":{"avatar":{"avatarViewModel":{"liveData":{"liveBadgeText":"LIVE"},"rendererContext":{"accessibilityContext":{"label":"Tap to watch live"}}}}}}}}}`;

  it('is live with the video the tab shows first', () => {
    expect(parseLiveTab(liveBody)).toEqual({ live: true, videoId: VIDEO_ID });
  });

  it('is live without a video when the page names none', () => {
    expect(parseLiveTab('{"liveBadgeText":"LIVE","label":"Tap to watch live"}')).toEqual({
      live: true,
      videoId: null,
    });
  });

  it('is not live without both marks', () => {
    expect(parseLiveTab('{"contents":{}}')).toEqual({ live: false, videoId: null });
    expect(
      parseLiveTab(`{"liveBadgeText":"LIVE","url":"i.ytimg.com/vi/${VIDEO_ID}/x.jpg"}`),
    ).toEqual({ live: false, videoId: null });
    expect(
      parseLiveTab(`{"label":"Tap to watch live","url":"i.ytimg.com/vi/${VIDEO_ID}/x.jpg"}`),
    ).toEqual({ live: false, videoId: null });
  });
});

describe('HttpYoutubeClient', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  function stubFetch(status: number, body: string) {
    return jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(body, { status }) as unknown as Awaited<ReturnType<typeof fetch>>,
      );
  }

  it('resolves a handle through the channel page and follows it to the id', async () => {
    const fetchMock = stubFetch(200, CHANNEL_PAGE);
    const client = new HttpYoutubeClient();

    await expect(
      client.resolveChannel({ kind: 'handle', handle: 'KFAFightArena' }),
    ).resolves.toEqual({ channelId: CHANNEL_ID, handle: 'KFAFightArena' });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://www.youtube.com/@KFAFightArena',
      expect.objectContaining({
        redirect: 'follow',
        headers: expect.objectContaining({ 'user-agent': expect.any(String) }),
      }),
    );
  });

  it('keeps the id the owner pasted when the page carries no handle', async () => {
    stubFetch(200, `<script>{"externalId":"${CHANNEL_ID}"}</script>`);
    const client = new HttpYoutubeClient();

    await expect(client.resolveChannel({ kind: 'id', channelId: CHANNEL_ID })).resolves.toEqual({
      channelId: CHANNEL_ID,
      handle: null,
    });
  });

  it('answers not-found for a 404 and for a page without a channel', async () => {
    stubFetch(404, '');
    const client = new HttpYoutubeClient();

    await expect(client.resolveChannel({ kind: 'handle', handle: 'nope' })).rejects.toBeInstanceOf(
      YoutubeChannelNotFoundError,
    );

    stubFetch(200, '<html>not a channel</html>');

    await expect(client.resolveChannel({ kind: 'handle', handle: 'nope' })).rejects.toBeInstanceOf(
      YoutubeChannelNotFoundError,
    );
  });

  it('answers unreachable for a consent wall, a 5xx and a refused connection', async () => {
    const client = new HttpYoutubeClient();

    stubFetch(200, '<html>Before you continue to YouTube</html>');
    await expect(client.resolveChannel({ kind: 'handle', handle: 'kfa' })).rejects.toBeInstanceOf(
      YoutubeUnreachableError,
    );

    stubFetch(503, '');
    await expect(client.listUploads(CHANNEL_ID)).rejects.toBeInstanceOf(YoutubeUnreachableError);

    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('getaddrinfo EAI_AGAIN'));
    await expect(client.readLive(CHANNEL_ID)).rejects.toBeInstanceOf(YoutubeUnreachableError);
  });

  it('reads the feed and the live tab through the same door', async () => {
    const client = new HttpYoutubeClient();

    stubFetch(200, FEED);
    await expect(client.listUploads(CHANNEL_ID)).resolves.toHaveLength(2);

    const fetchMock = stubFetch(200, '{"liveBadgeText":"LIVE","x":"Tap to watch live"}');
    await expect(client.readLive(CHANNEL_ID)).resolves.toEqual({ live: true, videoId: null });

    const [address, init] = fetchMock.mock.calls.at(-1) ?? [];

    // No credential in the address: the public browse endpoint answers without
    // one, so the client carries no key a secret scanner could flag.
    expect(String(address)).toBe('https://www.youtube.com/youtubei/v1/browse?prettyPrint=false');
    expect(init?.method).toBe('POST');
    expect(String(init?.body)).toContain(`"browseId":"${CHANNEL_ID}"`);
    expect(String(init?.body)).toContain('"params":"EgRsaXZl"');
  });
});
