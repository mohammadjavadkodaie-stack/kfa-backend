/**
 * The budgets of the two public company reads.
 *
 * Per address, because the caller has no session at all. A separate scope from
 * the single read, so exhausting one paging loop does not close the other
 * surface, and a separate pair from every staff route.
 *
 * Paging is cheap (one indexed read), so the minute window is generous enough
 * for a front end to walk several pages, while the hourly cap still stops a
 * script that tries to enumerate the whole table through short pages.
 */
export const PUBLIC_COMPANY_LIST_RATE_LIMIT_SCOPE = 'public-company-list';

export const PUBLIC_COMPANY_LIST_LIMITS = [
  { limit: 60, windowSeconds: 60 },
  { limit: 600, windowSeconds: 3_600 },
] as const;

/** The single-company read gets its own, slightly wider, per-address budget. */
export const PUBLIC_COMPANY_READ_RATE_LIMIT_SCOPE = 'public-company-read';

export const PUBLIC_COMPANY_READ_LIMITS = [
  { limit: 120, windowSeconds: 60 },
  { limit: 1_200, windowSeconds: 3_600 },
] as const;

/**
 * The logo picture has its own budget: a list page loads one picture per card,
 * so it must not eat the budget of the JSON reads, and a flood of image requests
 * must not close the cards.
 */
export const PUBLIC_COMPANY_LOGO_RATE_LIMIT_SCOPE = 'public-company-logo';

export const PUBLIC_COMPANY_LOGO_LIMITS = [
  { limit: 240, windowSeconds: 60 },
  { limit: 2_400, windowSeconds: 3_600 },
] as const;

/**
 * How long a proxy may keep one logo. Longer than the JSON: a logo changes
 * rarely, and the ETag below makes a replaced picture take effect at once.
 */
export const PUBLIC_COMPANY_LOGO_CACHE_SECONDS = 3_600;
