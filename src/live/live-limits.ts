/**
 * The budget of the public broadcast read.
 *
 * Per address, because the caller has no session at all. The page may poll while
 * a broadcast is on, so the minute window is wide enough for a normal visitor
 * and the hourly cap still stops a script from hammering the switch.
 */
export const PUBLIC_LIVE_RATE_LIMIT_SCOPE = 'public-live';

export const PUBLIC_LIVE_LIMITS = [
  { limit: 60, windowSeconds: 60 },
  { limit: 600, windowSeconds: 3_600 },
] as const;

/**
 * How long a proxy may keep the public answer. Short on purpose: switching the
 * broadcast on or off has to reach visitors within half a minute.
 */
export const PUBLIC_LIVE_CACHE_SECONDS = 30;
