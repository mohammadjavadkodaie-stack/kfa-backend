import { buildPosterArgs, buildProbeArgs, buildTranscodeArgs } from './ffmpeg/ffmpeg-args';
import { parseProbe } from './ffmpeg/probe-parse';
import { VideoProcessingError } from './ffmpeg/video-processor';
import { looksLikeVideo } from './videos.service';
import {
  issueVideoPlaybackToken,
  parseRange,
  verifyVideoPlaybackToken,
} from './video-playback-token';
import {
  parseCommentBody,
  parseRejectionReason,
  parseReportBody,
  sanitizeMediaText,
} from './video.dto';
import { MAX_COMMENT_LENGTH, MAX_VIDEO_SECONDS } from './media.constants';

const SECRET = 'test-only-video-playback-secret-0123456789';
const VIDEO = '11111111-1111-4111-8111-111111111111';
const NOW = Date.UTC(2026, 11, 5, 12, 0, 0);

const probe = (duration: number, width = 640, height = 360, audio = true) =>
  JSON.stringify({
    format: { duration: String(duration) },
    streams: [{ codec_type: 'video', width, height }, ...(audio ? [{ codec_type: 'audio' }] : [])],
  });

describe('ffmpeg arguments', () => {
  it('caps the transcode in five independent ways', () => {
    const args = buildTranscodeArgs('/tmp/kfa/input', '/tmp/kfa/public.mp4');

    expect(args).toContain('-nostdin');
    expect(
      args.slice(args.indexOf('-protocol_whitelist'), args.indexOf('-protocol_whitelist') + 2),
    ).toEqual(['-protocol_whitelist', 'file']);
    expect(args[args.indexOf('-t') + 1]).toBe(String(MAX_VIDEO_SECONDS));
    expect(args).toContain('-fs');
    expect(args[args.indexOf('-movflags') + 1]).toBe('+faststart');
    // Exactly one video and at most one audio stream.
    expect(args.filter((argument) => argument === '0:v:0')).toHaveLength(1);
    expect(args).toContain('0:a:0?');
  });

  it('never puts a caller value in an argument', () => {
    const args = buildTranscodeArgs('/tmp/a b/input;rm -rf', '/tmp/out.mp4');

    // One array element, which is what makes it an argument and not a command.
    expect(args).toContain('/tmp/a b/input;rm -rf');
    expect(args.some((argument) => argument.includes(';rm -rf ') || argument === 'rm')).toBe(false);
  });

  it('probes with json and the poster with one frame', () => {
    expect(buildProbeArgs('/tmp/in')).toContain('-print_format');
    const poster = buildPosterArgs('/tmp/in', '/tmp/poster.jpg', 12);

    expect(poster[poster.indexOf('-frames:v') + 1]).toBe('1');
    // The poster is never taken more than a second in.
    expect(poster[poster.indexOf('-ss') + 1]).toBe('1');
  });
});

describe('probe validation', () => {
  it('accepts a real clip and reports its shape', () => {
    expect(parseProbe(probe(12.7))).toEqual({
      durationSeconds: 12,
      width: 640,
      height: 360,
      hasAudio: true,
    });
  });

  it('refuses a clip over three minutes, a silent-only file and junk', () => {
    for (const json of [
      probe(MAX_VIDEO_SECONDS + 5),
      JSON.stringify({ format: { duration: '12' }, streams: [{ codec_type: 'audio' }] }),
      probe(0),
      probe(12, 9000, 9000),
      'not json',
      '{}',
    ]) {
      expect(() => parseProbe(json)).toThrow(VideoProcessingError);
    }
  });
});

describe('video containers', () => {
  const mp4 = Buffer.from('0000ftypisom0000', 'latin1');
  const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0]);

  it('recognises mp4 and webm from the bytes', () => {
    expect(looksLikeVideo(mp4, 'video/mp4')).toBe(true);
    expect(looksLikeVideo(webm, 'video/webm')).toBe(true);
  });

  it('refuses a video that lies about its container', () => {
    for (const [bytes, type] of [
      [mp4, 'video/webm'],
      [webm, 'video/mp4'],
      [Buffer.from('MZ', 'latin1'), 'video/mp4'],
      [Buffer.from('<html>', 'utf8'), 'video/webm'],
      [Buffer.alloc(0), 'video/mp4'],
    ] as const) {
      expect(looksLikeVideo(bytes, type)).toBe(false);
    }
  });
});

describe('playback token', () => {
  const mint = (owner = false, asset: 'video' | 'poster' = 'video') =>
    issueVideoPlaybackToken({
      secret: SECRET,
      videoId: VIDEO,
      asset,
      owner,
      ttlSeconds: 600,
      nowMs: NOW,
    });

  it('round-trips its claims', () => {
    const claims = verifyVideoPlaybackToken({ secret: SECRET, token: mint(), nowMs: NOW });

    expect(claims).toMatchObject({ videoId: VIDEO, asset: 'video', owner: false });
    expect(claims?.exp).toBe(Math.floor(NOW / 1_000) + 600);
  });

  it('refuses a tampered, foreign, expired or wrongly-scoped token', () => {
    const token = mint();
    const signature = token.split('.')[1] ?? '';
    const forge = (scope: string, owner: boolean): string =>
      Buffer.from(
        JSON.stringify({
          v: 1,
          s: scope,
          nonce: 'a'.repeat(22),
          videoId: VIDEO,
          asset: 'video',
          owner,
          exp: Math.floor(NOW / 1_000) + 600,
        }),
        'utf8',
      ).toString('base64url');

    expect(verifyVideoPlaybackToken({ secret: SECRET, token, nowMs: NOW })).not.toBeNull();
    expect(
      verifyVideoPlaybackToken({
        secret: SECRET,
        token: `${forge('video_play', true)}.${signature}`,
        nowMs: NOW,
      }),
    ).toBeNull();
    expect(
      verifyVideoPlaybackToken({
        secret: SECRET,
        token: `${forge('support_attachment', false)}.${signature}`,
        nowMs: NOW,
      }),
    ).toBeNull();
    expect(verifyVideoPlaybackToken({ secret: SECRET, token, nowMs: NOW + 600_000 })).toBeNull();
    expect(
      verifyVideoPlaybackToken({ secret: 'another-secret-0123456789abcdef', token, nowMs: NOW }),
    ).toBeNull();
    expect(verifyVideoPlaybackToken({ secret: SECRET, token: 'junk', nowMs: NOW })).toBeNull();
  });
});

describe('range', () => {
  it('parses the three forms a player sends', () => {
    expect(parseRange('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 });
    expect(parseRange('bytes=500-', 1000)).toEqual({ start: 500, end: 999 });
    expect(parseRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRange('bytes=0-99999', 1000)).toEqual({ start: 0, end: 999 });
  });

  it('refuses everything else instead of guessing', () => {
    for (const header of [
      '',
      'bytes=',
      'bytes=1000-',
      'bytes=900-100',
      'bytes=0-1,5-6',
      'items=0-1',
      'bytes=-0',
    ]) {
      expect(parseRange(header, 1000)).toBeNull();
    }
    expect(parseRange(undefined, 1000)).toBeNull();
  });
});

describe('media text', () => {
  it('escapes markup and keeps the length', () => {
    expect(sanitizeMediaText(' <b>hi</b> ')).toBe('&lt;b&gt;hi&lt;/b&gt;');
    expect(parseCommentBody({ body: ' a  b ' })).toBe('a b');
    expect(() => parseCommentBody({ body: ' '.repeat(3) })).toThrow();
    expect(() => parseCommentBody({ body: 'x'.repeat(MAX_COMMENT_LENGTH + 1) })).toThrow();
    expect(() => parseCommentBody({ body: 'ok', extra: 'no' })).toThrow();
  });

  it('requires a real rejection reason and reads a report', () => {
    expect(parseRejectionReason({ reason: '  Not our sport  ' })).toBe('Not our sport');
    expect(() => parseRejectionReason({ reason: '  ' })).toThrow();
    expect(() => parseRejectionReason({})).toThrow();
    expect(parseReportBody({ reason: 'SPAM' })).toEqual({ reason: 'SPAM', note: null });
    expect(() => parseReportBody({ reason: 'WHATEVER' })).toThrow();
  });
});
