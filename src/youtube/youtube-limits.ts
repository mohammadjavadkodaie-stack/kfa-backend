/**
 * The budgets of every call the API makes to YouTube (stage 29).
 *
 * Nothing here is a YouTube Data API quota: the channel is read through the
 * same public pages a browser loads, so the cost of one call is a few hundred
 * kilobytes and a second or two. The numbers below are what keeps that traffic
 * small: one call per minute for the live check, one feed read per half hour
 * for the archive, and a timeout short enough that a visitor never waits on a
 * site that does not answer.
 */

/** How long one request to YouTube may take before it is abandoned. */
export const YOUTUBE_FETCH_TIMEOUT_MS = 5_000;

/**
 * How long the answer to "is the channel live right now" is kept in memory.
 * A minute is short enough that going live lands on the next page view and
 * long enough that a crowd on `/live` costs one call, not one call each.
 */
export const YOUTUBE_LIVE_CACHE_MS = 60_000;

/**
 * How long a failed live check is kept. A failure must not be cached for the
 * full minute - a dropped connection would then hide a broadcast that is on -
 * but it must be cached at all, or an outage of YouTube turns a crowd on `/live`
 * into one outbound call per visitor.
 */
export const YOUTUBE_LIVE_FAILURE_CACHE_MS = 15_000;

/**
 * How often the public archive refreshes itself from the channel feed. The
 * feed brings the fifteen newest uploads, so half an hour is more than enough
 * to never miss a video.
 */
export const YOUTUBE_ARCHIVE_SYNC_INTERVAL_MS = 30 * 60_000;

/** The feed carries at most fifteen entries; the cap keeps a huge feed bounded. */
export const YOUTUBE_FEED_MAX_ENTRIES = 15;
