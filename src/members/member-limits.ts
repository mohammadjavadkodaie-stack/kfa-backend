/**
 * The budgets of the two public member reads and the portrait route.
 *
 * Per address, because a visitor has no session at all. The list, the single
 * read and the portrait each have their own scope, so exhausting one does not
 * close the others.
 */
export const PUBLIC_MEMBERS_LIST_RATE_LIMIT_SCOPE = 'public-members-list';

export const PUBLIC_MEMBERS_LIST_LIMITS = [
  { limit: 60, windowSeconds: 60 },
  { limit: 600, windowSeconds: 3_600 },
] as const;

export const PUBLIC_MEMBERS_READ_RATE_LIMIT_SCOPE = 'public-members-read';

export const PUBLIC_MEMBERS_READ_LIMITS = [
  { limit: 120, windowSeconds: 60 },
  { limit: 1_200, windowSeconds: 3_600 },
] as const;

export const PUBLIC_MEMBERS_PHOTO_RATE_LIMIT_SCOPE = 'public-members-photo';

export const PUBLIC_MEMBERS_PHOTO_LIMITS = [
  { limit: 240, windowSeconds: 60 },
  { limit: 2_400, windowSeconds: 3_600 },
] as const;

/** How long a proxy may keep a public answer; an edit lands within a minute. */
export const PUBLIC_MEMBERS_CACHE_SECONDS = 60;

/** A portrait changes rarely; the ETag makes a replaced one land at once. */
export const PUBLIC_MEMBERS_PHOTO_CACHE_SECONDS = 3_600;
