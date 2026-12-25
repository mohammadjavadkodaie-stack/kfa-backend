import { BadRequestException } from '@nestjs/common';
import { parseYoutubeChannel, parseYoutubeChannelTarget } from './youtube.dto';

/**
 * The channel gate: what the owner may paste and what the server keeps.
 */

const CHANNEL_ID = 'UCLLxN3B9zZoYy2d0KcNpARg';

describe('parseYoutubeChannelTarget', () => {
  it('reads the handle out of every shape the panel accepts', () => {
    const values = [
      'KFAFightArena',
      '@KFAFightArena',
      '  @KFAFightArena  ',
      'https://www.youtube.com/@KFAFightArena',
      'youtube.com/@KFAFightArena',
      'https://m.youtube.com/@KFAFightArena',
      'https://www.youtube.com/@KFAFightArena?si=abc',
      'https://www.youtube.com/c/KFAFightArena',
      'https://www.youtube.com/user/KFAFightArena',
      'kfa.fight-arena_1',
    ];

    for (const value of values) {
      expect(parseYoutubeChannelTarget(value)).toEqual({
        kind: 'handle',
        handle: value === 'kfa.fight-arena_1' ? 'kfa.fight-arena_1' : 'KFAFightArena',
      });
    }
  });

  it('reads the channel id out of a bare id and a channel link', () => {
    for (const value of [
      CHANNEL_ID,
      `https://www.youtube.com/channel/${CHANNEL_ID}`,
      `youtube.com/channel/${CHANNEL_ID}/videos`,
      `https://m.youtube.com/channel/${CHANNEL_ID}`,
    ]) {
      expect(parseYoutubeChannelTarget(value)).toEqual({ kind: 'id', channelId: CHANNEL_ID });
    }
  });

  it('refuses anything that is not a YouTube channel', () => {
    for (const value of [
      '',
      '   ',
      'ab',
      'not a channel',
      `https://vimeo.com/channel/${CHANNEL_ID}`,
      `https://www.youtube.com.example.net/@KFAFightArena`,
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://www.youtube.com/channel/not-a-channel-id',
      'https://www.youtube.com/playlist?list=PLdQw4w9WgXcQ',
      'ftp://www.youtube.com/@KFAFightArena',
      `@${'a'.repeat(200)}`,
    ]) {
      expect(parseYoutubeChannelTarget(value)).toBeNull();
    }
  });

  it('reads a mistyped id as a handle, which YouTube then refuses by name', () => {
    // A handle may start with "UC" too, so the gate cannot tell a typo from a
    // name: the lookup answers 404 and the panel says the channel is unknown.
    expect(parseYoutubeChannelTarget('UCtoo-short')).toEqual({
      kind: 'handle',
      handle: 'UCtoo-short',
    });
  });
});

describe('parseYoutubeChannel', () => {
  it('parses the one key the route carries', () => {
    expect(parseYoutubeChannel({ channel: '@KFAFightArena' })).toEqual({
      kind: 'handle',
      handle: 'KFAFightArena',
    });
  });

  it('refuses a missing, extra or empty key', () => {
    for (const body of [
      undefined,
      {},
      { channel: '' },
      { channel: '  ' },
      { channel: 'x', extra: 1 },
    ]) {
      expect(() => parseYoutubeChannel(body)).toThrow(BadRequestException);
    }
  });

  it('refuses a value that is not a channel', () => {
    expect(() => parseYoutubeChannel({ channel: 'https://example.net/@KFA' })).toThrow(
      BadRequestException,
    );
  });
});
