/**
 * The budget of the one public champion route.
 *
 * A home page reads the card once per render, so these are loose enough for a
 * busy day and tight enough that a script cannot hammer the profile join. The
 * budget is per address: the caller has no identity.
 */

export const PUBLIC_CHAMPION_RATE_LIMIT_SCOPE = 'public-season-champion';

export const PUBLIC_CHAMPION_LIMITS = [
  { limit: 60, windowSeconds: 60 },
  { limit: 600, windowSeconds: 3_600 },
] as const;

/** How long a proxy may keep the answer; a new champion lands within this window. */
export const PUBLIC_CHAMPION_CACHE_SECONDS = 30;
