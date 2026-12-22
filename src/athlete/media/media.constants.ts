/**
 * The numbers the athlete media feature is built on. They live in one file so
 * the upload gate, the ffmpeg caps, the database CHECKs and the message catalog
 * all quote the same limits.
 */

/** Largest clip accepted, checked before a byte is written to disk. */
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;

/** Longest clip: three minutes, as the roadmap states. */
export const MAX_VIDEO_SECONDS = 180;

/** One profile may hold this many clips at once (pending and approved together). */
export const MAX_VIDEOS_PER_PROFILE = 6;

/** Caption is optional; the same rule as a photo caption. */
export const MAX_VIDEO_CAPTION_LENGTH = 200;

/** A comment is a sentence or two, never an essay. */
export const MAX_COMMENT_LENGTH = 600;

/** Comments and the clip list page at a fixed size. */
export const MEDIA_PAGE_SIZE = 20;

/** The two container types the upload route accepts; ffmpeg decides the rest. */
export const VIDEO_CONTENT_TYPES = ['video/mp4', 'video/webm'] as const;

export type VideoContentType = (typeof VIDEO_CONTENT_TYPES)[number];

/**
 * Version of the content rules every uploader accepts.
 *
 * The text itself lives in the four message catalogs (`mediaRules`), keyed by
 * this number; bumping it makes every account read and accept them again before
 * its next upload. It is a reviewed code change, never a database value.
 */
export const CONTENT_RULES_VERSION = 1;

/** How long a playback link stays usable. Long enough to watch, short enough to leak little. */
export const VIDEO_PLAYBACK_TTL_SECONDS = 600;

/** A clip reported this often leaves the public list until staff decide. */
export const VIDEO_REPORT_HIDE_THRESHOLD = 5;
