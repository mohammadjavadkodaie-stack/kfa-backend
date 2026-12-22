/**
 * The numbers of the membership card (Stage 21). Kept in one file so the panel,
 * the member page and the public verification route cannot disagree about them.
 */

/** Prefix of every serial; the model CHECK in the migration expects it too. */
export const CARD_SERIAL_PREFIX = 'KFA';

/**
 * Crockford base32: no I, L, O or U, so a code read off a card cannot be
 * mistaken for another one (`1` vs `I`, `0` vs `O`).
 */
export const CARD_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Twelve characters, printed as four-four-four: `ABCD-2345-EFGH`. */
export const CARD_CODE_LENGTH = 12;
export const CARD_CODE_GROUP_SIZE = 4;

/** How often a colliding code is regenerated before the request fails. */
export const CARD_CODE_ATTEMPTS = 4;

/** Digits a national-id number may hold. No length rule: athletes are global. */
export const NATIONAL_ID_MAX_DIGITS = 32;

/** How many periods and cards one panel page asks for. */
export const ADMIN_PERIOD_LIST_LIMIT = 20;
export const ADMIN_CARD_LIST_LIMIT = 100;

/**
 * The public verification budget. Per address, because the caller has no
 * session: a crowd scanning one card at a gate must fit in a minute, while a
 * script guessing codes is stopped by the hourly cap.
 */
export const PUBLIC_CARD_RATE_LIMIT_SCOPE = 'public-card';

export const PUBLIC_CARD_LIMITS = [
  { limit: 30, windowSeconds: 60 },
  { limit: 300, windowSeconds: 3_600 },
] as const;

/**
 * How long a proxy may keep a verification answer. Short: revoking a card has
 * to reach the next scan, so a minute is the whole point of the cache.
 */
export const PUBLIC_CARD_CACHE_SECONDS = 60;
