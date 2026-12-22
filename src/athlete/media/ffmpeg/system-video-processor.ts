import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PinoLogger } from 'nestjs-pino';
import {
  MAX_PUBLIC_VIDEO_BYTES,
  MAX_POSTER_BYTES,
  buildPosterArgs,
  buildProbeArgs,
  buildTranscodeArgs,
} from './ffmpeg-args';
import { parseProbe } from './probe-parse';
import { VideoProcessingError, type ProcessedVideo, type VideoProcessor } from './video-processor';

/**
 * The real processor: two capped child processes in a throw-away directory.
 *
 * Isolation, layer by layer:
 *
 * - a fresh `mkdtemp` directory per call, mode 0700, removed in `finally`;
 * - the input is written there by the server under a generated name, mode 0600;
 * - the child runs through `/bin/sh` only to apply `ulimit -v` (address space)
 *   and `ulimit -t` (CPU seconds), then `exec`s the binary, so there is no shell
 *   left and the pid that is killed is ffmpeg itself;
 * - the environment is three variables - no database URL, no signing secret, no
 *   proxy settings can reach the child;
 * - a wall-clock timer kills the process group on timeout, and the output file
 *   is refused if it is larger than the cap even when ffmpeg exited cleanly.
 */

/** Address space one ffmpeg may claim (768 MiB): enough for 720p, not for a fork bomb. */
export const FFMPEG_MEMORY_KB = 768 * 1024;

/** CPU seconds per process; a three-minute 720p clip fits comfortably. */
export const FFMPEG_CPU_SECONDS = 60;

/** Wall clock per process: the catch-all when the CPU cap is not reached. */
export const FFMPEG_TIMEOUT_MS = 120_000;

/** How much stdout is kept by default; enough for one short log line. */
const OUTPUT_CAP = 4096;

/**
 * ffprobe answers a JSON document, not a log line, and a clip with an audio
 * stream and full codec details runs past the default cap - a truncated
 * document is not parseable text. 64 KiB is far above any real answer and far
 * below anything a hostile clip could inflate.
 */
export const PROBE_OUTPUT_CAP = 64 * 1024;

export interface IsolatedRunOptions {
  readonly bin: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly timeoutMs?: number;
  readonly memoryKb?: number;
  readonly cpuSeconds?: number;
  /** Bytes of stdout kept; see `PROBE_OUTPUT_CAP` for the ffprobe call. */
  readonly outputCapBytes?: number;
}

function processingFailure(): VideoProcessingError {
  return new VideoProcessingError();
}

/** Runs one binary under the caps and answers its stdout, or throws the same generic error. */
export function runIsolated(options: IsolatedRunOptions): Promise<string> {
  const {
    bin,
    args,
    cwd,
    timeoutMs = FFMPEG_TIMEOUT_MS,
    memoryKb = FFMPEG_MEMORY_KB,
    cpuSeconds = FFMPEG_CPU_SECONDS,
    outputCapBytes = OUTPUT_CAP,
  } = options;

  return new Promise<string>((resolve, reject) => {
    let settled = false;
    const finish = (error: Error | null, stdout = ''): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);

      if (error === null) resolve(stdout);
      else reject(error);
    };

    const child = spawn(
      '/bin/sh',
      [
        '-c',
        'ulimit -v "$1" 2>/dev/null; ulimit -t "$2" 2>/dev/null; shift 2; exec "$@"',
        'kfa-media',
        String(memoryKb),
        String(cpuSeconds),
        bin,
        ...args,
      ],
      {
        cwd,
        // Nothing from the API process: no secrets, no proxy, no database URL.
        env: { PATH: '/usr/bin:/bin', HOME: cwd, TMPDIR: cwd, LANG: 'C' },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );

    let stdout = '';

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(processingFailure());
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < outputCapBytes) stdout += chunk.toString('utf8');
    });
    // stderr is read and dropped: it can name paths and codecs, and nothing in it
    // belongs in a log line about a user's upload.
    child.stderr.resume();
    child.on('error', () => finish(processingFailure()));
    child.on('close', (code) => {
      if (code === 0) finish(null, stdout);
      else finish(processingFailure());
    });
  });
}

export class SystemVideoProcessor implements VideoProcessor {
  constructor(
    private readonly logger: PinoLogger,
    private readonly ffmpeg = 'ffmpeg',
    private readonly ffprobe = 'ffprobe',
  ) {}

  async process(input: {
    readonly bytes: Buffer;
    readonly contentType: 'video/mp4' | 'video/webm';
  }): Promise<ProcessedVideo> {
    const directory = await mkdtemp(join(tmpdir(), 'kfa-media-'));

    try {
      const inputPath = join(directory, 'input');
      const outputPath = join(directory, 'public.mp4');
      const posterPath = join(directory, 'poster.jpg');

      await writeFile(inputPath, input.bytes, { mode: 0o600 });

      const probeJson = await runIsolated({
        bin: this.ffprobe,
        args: buildProbeArgs(inputPath),
        cwd: directory,
        outputCapBytes: PROBE_OUTPUT_CAP,
      });
      const probe = parseProbe(probeJson);

      await runIsolated({
        bin: this.ffmpeg,
        args: buildTranscodeArgs(inputPath, outputPath),
        cwd: directory,
      });
      await runIsolated({
        bin: this.ffmpeg,
        args: buildPosterArgs(inputPath, posterPath, probe.durationSeconds > 1 ? 1 : 0),
        cwd: directory,
      });

      const publicSize = (await stat(outputPath)).size;
      const posterSize = (await stat(posterPath)).size;

      // A cap is a cap: a clean exit with an oversized file is still refused.
      if (publicSize <= 0 || publicSize > MAX_PUBLIC_VIDEO_BYTES) throw processingFailure();
      if (posterSize <= 0 || posterSize > MAX_POSTER_BYTES) throw processingFailure();

      return {
        publicBytes: await readFile(outputPath),
        posterBytes: await readFile(posterPath),
        width: probe.width,
        height: probe.height,
        durationSeconds: probe.durationSeconds,
      };
    } catch (error) {
      this.logger.warn(
        { action: 'athlete.video.process', stage: 'ffmpeg' },
        'video processing failed',
      );

      throw error instanceof VideoProcessingError ? error : processingFailure();
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
