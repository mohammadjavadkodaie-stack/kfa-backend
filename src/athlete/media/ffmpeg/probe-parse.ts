import { MAX_VIDEO_SECONDS } from '../media.constants';
import { VideoProcessingError, type VideoProbe } from './video-processor';

/**
 * What ffprobe said, turned into the few facts the pipeline needs - or a refusal.
 *
 * The parser is pure, so the rules can be read and tested without a process: one
 * video stream, a duration between a moment and three minutes, dimensions inside
 * what a browser and a decoder handle, and no reliance on the container's own
 * claims beyond that.
 */

interface RawStream {
  readonly codec_type?: string;
  readonly width?: number;
  readonly height?: number;
}

interface RawProbe {
  readonly format?: { readonly duration?: string };
  readonly streams?: readonly RawStream[];
}

function fail(): never {
  throw new VideoProcessingError();
}

export function parseProbe(json: string): VideoProbe {
  let decoded: RawProbe;

  try {
    decoded = JSON.parse(json) as RawProbe;
  } catch {
    return fail();
  }

  const streams = Array.isArray(decoded.streams) ? decoded.streams : [];
  const video = streams.find((stream) => stream.codec_type === 'video');

  if (video === undefined) return fail();

  const width = Number(video.width);
  const height = Number(video.height);
  const duration = Number(decoded.format?.duration ?? 0);

  if (!Number.isFinite(duration) || duration <= 0) return fail();
  if (duration > MAX_VIDEO_SECONDS + 1) return fail();
  if (!Number.isInteger(width) || !Number.isInteger(height)) return fail();
  if (width < 16 || height < 16 || width > 4096 || height > 4096) return fail();

  return {
    // Whole seconds, rounded down, and never zero for a real clip.
    durationSeconds: Math.max(1, Math.floor(duration)),
    width,
    height,
    hasAudio: streams.some((stream) => stream.codec_type === 'audio'),
  };
}
