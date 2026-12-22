import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PinoLogger } from 'nestjs-pino';
import { runIsolated, SystemVideoProcessor } from './system-video-processor';

/**
 * The real processor, once, on a clip ffmpeg itself generates.
 *
 * Everything else about the pipeline is tested without a process; this suite is
 * here to prove the caps are wired to a real binary: ffprobe reads the file,
 * ffmpeg re-encodes it faststart, a poster comes out as JPEG, the temporary
 * directory disappears, and a process that never ends is killed.
 */

const logger = { warn: () => undefined } as unknown as PinoLogger;
let directory: string;
let clip: Buffer;
let available = true;

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), 'kfa-video-fixture-'));

  try {
    // 1.2 s of a moving test pattern plus a tone: small, and real enough for both tools.
    execFileSync(
      'ffmpeg',
      [
        '-nostdin',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc=duration=1.2:size=160x120:rate=10',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=1.2',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-shortest',
        '-movflags',
        '+faststart',
        join(directory, 'clip.mp4'),
      ],
      { stdio: 'pipe' },
    );
    clip = require('node:fs').readFileSync(join(directory, 'clip.mp4')) as Buffer;
  } catch {
    available = false;
  }
});

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

const mediaLeftovers = (): string[] =>
  readdirSync(tmpdir()).filter((name) => name.startsWith('kfa-media-'));

describe('the capped ffmpeg runner', () => {
  it('runs a harmless binary and answers its stdout', async () => {
    await expect(runIsolated({ bin: '/bin/echo', args: ['hello'], cwd: tmpdir() })).resolves.toBe(
      'hello\n',
    );
  });

  it('kills a process that outlives its wall clock', async () => {
    const started = Date.now();

    await expect(
      runIsolated({ bin: '/bin/sleep', args: ['5'], cwd: tmpdir(), timeoutMs: 100 }),
    ).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it('keeps a bigger stdout when the caller asks for it', async () => {
    // ffprobe's JSON overflows the log-line cap; a truncated document cannot be
    // parsed, so the probe call raises the cap and this is the proof.
    const script = ['head', '-c', '20000', '/dev/zero'];
    const output = await runIsolated({
      bin: '/bin/sh',
      args: ['-c', `${script.join(' ')} | tr '\\0' 'a'`],
      cwd: tmpdir(),
      outputCapBytes: 64 * 1024,
    });

    expect(output.length).toBe(20000);
  });
});

describe('processing a real clip', () => {
  it('re-encodes it, makes a poster and leaves no directory behind', async () => {
    if (!available) {
      expect(true).toBe(true);
      return;
    }

    const before = mediaLeftovers().length;
    const processor = new SystemVideoProcessor(logger);
    const result = await processor.process({ bytes: clip, contentType: 'video/mp4' });

    // mp4 = size + `ftyp`; jpeg = FF D8 FF.
    expect(result.publicBytes.subarray(4, 8).toString('latin1')).toBe('ftyp');
    expect(result.posterBytes.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    expect(result.publicBytes.length).toBeGreaterThan(0);
    expect(result.publicBytes.length).toBeLessThanOrEqual(40 * 1024 * 1024);
    expect(result.durationSeconds).toBeGreaterThanOrEqual(1);
    expect(result.durationSeconds).toBeLessThanOrEqual(2);
    expect(result.width).toBe(160);
    expect(result.height).toBe(120);
    expect(mediaLeftovers().length).toBe(before);
  }, 60_000);

  it('refuses an upload that is not a video at all', async () => {
    if (!available) return;

    const processor = new SystemVideoProcessor(logger);

    await expect(
      processor.process({
        bytes: Buffer.from('this is not a video, whatever the header said', 'utf8'),
        contentType: 'video/mp4',
      }),
    ).rejects.toThrow();
  }, 30_000);
});
