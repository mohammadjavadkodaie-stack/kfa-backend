import { BadRequestException } from '@nestjs/common';
import { parseLiveUpdate, parseYoutubeVideoId } from './live.dto';

/** The id every accepted link below carries. */
const ID = 'dQw4w9WgXcQ';

describe('parseYoutubeVideoId', () => {
  it.each([
    ID,
    `https://www.youtube.com/watch?v=${ID}`,
    `https://youtube.com/watch?v=${ID}&t=42s`,
    `https://m.youtube.com/watch?feature=share&v=${ID}`,
    `https://youtu.be/${ID}`,
    `https://youtu.be/${ID}?si=abc`,
    `https://www.youtube.com/live/${ID}`,
    `https://www.youtube.com/embed/${ID}`,
    `https://www.youtube-nocookie.com/embed/${ID}`,
    `https://www.youtube.com/shorts/${ID}`,
    `youtube.com/watch?v=${ID}`,
    `  ${ID}  `,
  ])('reads the id out of %s', (value) => {
    expect(parseYoutubeVideoId(value)).toBe(ID);
  });

  it.each([
    '',
    '   ',
    'not a link',
    'dQw4w9WgXc',
    'dQw4w9WgXcQQ',
    'dQw4w9WgX!Q',
    'https://vimeo.com/123456789',
    'https://www.youtube.com.example.net/watch?v=' + ID,
    'https://evil.test/?next=https://youtube.com/watch?v=' + ID,
    `ftp://youtube.com/watch?v=${ID}`,
    `https://www.youtube.com/playlist?list=PL${ID}`,
    `https://www.youtube.com/channel/${ID}`,
  ])('refuses %s', (value) => {
    expect(parseYoutubeVideoId(value)).toBeNull();
  });
});

describe('parseLiveUpdate', () => {
  it('keeps the id while switching the broadcast off', () => {
    expect(parseLiveUpdate({ enabled: false, videoId: `https://youtu.be/${ID}` })).toEqual({
      enabled: false,
      videoId: ID,
    });
  });

  it('switches on with a pasted link', () => {
    expect(
      parseLiveUpdate({ enabled: true, videoId: `https://www.youtube.com/live/${ID}` }),
    ).toEqual({
      enabled: true,
      videoId: ID,
    });
  });

  it('forgets the id when it is sent empty and the switch is off', () => {
    expect(parseLiveUpdate({ enabled: false, videoId: null })).toEqual({
      enabled: false,
      videoId: null,
    });
  });

  it('refuses to switch on without an id', () => {
    expect(() => parseLiveUpdate({ enabled: true, videoId: null })).toThrow(BadRequestException);
  });

  it('refuses a link that is not a YouTube video', () => {
    expect(() => parseLiveUpdate({ enabled: true, videoId: 'https://vimeo.com/1' })).toThrow(
      BadRequestException,
    );
  });

  it('refuses a missing or extra key and a non boolean switch', () => {
    expect(() => parseLiveUpdate({ videoId: ID })).toThrow(BadRequestException);
    expect(() => parseLiveUpdate({ enabled: true, videoId: ID, host: 'x' })).toThrow(
      BadRequestException,
    );
    expect(() => parseLiveUpdate({ enabled: 'true', videoId: ID })).toThrow(BadRequestException);
    expect(() => parseLiveUpdate(null)).toThrow(BadRequestException);
  });

  it('trims the pasted value before reading it', () => {
    expect(parseLiveUpdate({ enabled: true, videoId: `  //youtu.be/${ID}  ` })).toEqual({
      enabled: true,
      videoId: ID,
    });
  });
});
