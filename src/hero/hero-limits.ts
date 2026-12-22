/**
 * The budgets of the two public hero routes.
 *
 * A home page fetches one list and a handful of pictures, so these are loose
 * enough for a busy day and tight enough that a script cannot walk slide ids.
 * Both are per address: the caller has no identity.
 */

export const PUBLIC_HERO_LIST_RATE_LIMIT_SCOPE = 'public-hero-list';
export const PUBLIC_HERO_IMAGE_RATE_LIMIT_SCOPE = 'public-hero-image';

export const PUBLIC_HERO_LIST_LIMITS = [
  { limit: 60, windowSeconds: 60 },
  { limit: 600, windowSeconds: 3_600 },
] as const;

export const PUBLIC_HERO_IMAGE_LIMITS = [
  { limit: 120, windowSeconds: 60 },
  { limit: 1_200, windowSeconds: 3_600 },
] as const;

/** How long a proxy may keep the list; a new slide lands within this window. */
export const PUBLIC_HERO_LIST_CACHE_SECONDS = 30;

/** How long a picture may be cached; the ETag makes a replaced one land at once. */
export const PUBLIC_HERO_IMAGE_CACHE_SECONDS = 300;
