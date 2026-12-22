import type { VideoContentType } from '../media.constants';

/**
 * Turning an untrusted upload into two files that are safe to publish.
 *
 * The interface exists so the routes and their tests never depend on ffmpeg
 * itself: the real implementation runs a capped child process, the tests hand in
 * a fake that answers with fixed bytes.
 */

export interface VideoProbe {
  readonly durationSeconds: number;
  readonly width: number;
  readonly height: number;
  readonly hasAudio: boolean;
}

export interface ProcessedVideo {
  /** The re-encoded, faststart MP4 the world may stream. */
  readonly publicBytes: Buffer;
  /** One JPEG frame from the clip; re-encoded, so no metadata survives. */
  readonly posterBytes: Buffer;
  readonly width: number;
  readonly height: number;
  readonly durationSeconds: number;
}

export interface VideoProcessor {
  process(input: {
    readonly bytes: Buffer;
    readonly contentType: VideoContentType;
  }): Promise<ProcessedVideo>;
}

/** DI token: the real processor in production, a fake in every test. */
export const VIDEO_PROCESSOR = Symbol('VIDEO_PROCESSOR');

/** One refusal for every problem: a bad file and a broken tool read alike. */
export class VideoProcessingError extends Error {
  constructor() {
    super('video could not be processed');
    this.name = 'VideoProcessingError';
  }
}
