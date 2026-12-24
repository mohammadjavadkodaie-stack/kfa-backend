/**
 * The budgets of the two public archive reads.
 *
 * Per address, because a visitor has no session at all. The archive page walks
 * the cursor on the server, so the minute window is wide enough for a normal
 * render while the hourly cap still stops a script from enumerating every row.
 */
export const PUBLIC_ARCHIVE_LIST_RATE_LIMIT_SCOPE = 'public-archive-list';

export const PUBLIC_ARCHIVE_LIST_LIMITS = [
  { limit: 60, windowSeconds: 60 },
  { limit: 600, windowSeconds: 3_600 },
] as const;

export const PUBLIC_ARCHIVE_READ_RATE_LIMIT_SCOPE = 'public-archive-read';

export const PUBLIC_ARCHIVE_READ_LIMITS = [
  { limit: 120, windowSeconds: 60 },
  { limit: 1_200, windowSeconds: 3_600 },
] as const;

/** How long a proxy may keep a public answer; an edit lands within a minute. */
export const PUBLIC_ARCHIVE_CACHE_SECONDS = 60;
