import { WEIGHT_CLASSES, type WeightClass } from '../athlete/profile/athlete-profile.repository';

/**
 * The vocabulary the public standings and the athlete directory speak (stage
 * 24). It is the same list the resume uses, so a profile, a result and a
 * standings row can never disagree about what a weight class is called.
 */
export const STANDINGS_WEIGHT_CLASSES = WEIGHT_CLASSES;

export const STANDINGS_GENDERS = ['male', 'female'] as const;
export type StandingsGender = (typeof STANDINGS_GENDERS)[number];

/**
 * Age groups are derived from `dateOfBirth` at read time, never stored: a
 * junior stops being one on their birthday without anybody editing a row.
 * Under 18 is junior (the same line the minor rules use), 40 and over is
 * veteran, everything in between is senior.
 */
export const STANDINGS_AGE_GROUPS = ['junior', 'senior', 'veteran'] as const;
export type StandingsAgeGroup = (typeof STANDINGS_AGE_GROUPS)[number];

export const JUNIOR_BELOW_AGE = 18;
export const VETERAN_FROM_AGE = 40;

/** A calendar day in UTC; every age boundary is measured in whole UTC years. */
export function utcDay(value: Date): Date {
  return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
}

/** The same calendar day `years` years earlier (29 February lands on 1 March). */
export function yearsBefore(day: Date, years: number): Date {
  const shifted = new Date(day.getTime());
  shifted.setUTCFullYear(shifted.getUTCFullYear() - years);
  return utcDay(shifted);
}

/** Whole years between two calendar days, counted the way a birthday works. */
export function ageInYears(dateOfBirth: Date, today: Date): number {
  const birth = utcDay(dateOfBirth);
  const day = utcDay(today);
  let age = day.getUTCFullYear() - birth.getUTCFullYear();
  const beforeBirthday =
    day.getUTCMonth() < birth.getUTCMonth() ||
    (day.getUTCMonth() === birth.getUTCMonth() && day.getUTCDate() < birth.getUTCDate());

  if (beforeBirthday) age -= 1;

  return age;
}

export function ageGroupOf(dateOfBirth: Date, today: Date): StandingsAgeGroup {
  const age = ageInYears(dateOfBirth, today);

  if (age < JUNIOR_BELOW_AGE) return 'junior';
  if (age < VETERAN_FROM_AGE) return 'senior';

  return 'veteran';
}

/**
 * The birth-date window of one age group, as a half-open range: `after` is an
 * exclusive lower bound and `onOrBefore` an inclusive upper one. The three
 * windows partition every date of birth, so no athlete falls between two groups
 * or into none.
 */
export function birthRangeOf(
  ageGroup: StandingsAgeGroup,
  today: Date,
): { after?: Date; onOrBefore?: Date } {
  const day = utcDay(today);

  if (ageGroup === 'junior') return { after: yearsBefore(day, JUNIOR_BELOW_AGE) };
  if (ageGroup === 'senior') {
    return {
      after: yearsBefore(day, VETERAN_FROM_AGE),
      onOrBefore: yearsBefore(day, JUNIOR_BELOW_AGE),
    };
  }

  return { onOrBefore: yearsBefore(day, VETERAN_FROM_AGE) };
}

/** How long a public content answer may be cached; short, like every other read. */
export const PUBLIC_CONTENT_CACHE_SECONDS = 30;

/** Per-address budgets of the five public reads. */
export const PUBLIC_CONTENT_LIST_LIMITS = [
  { limit: 120, windowSeconds: 60 },
  { limit: 1_200, windowSeconds: 3_600 },
] as const;
export const PUBLIC_CONTENT_LIST_RATE_LIMIT_SCOPE = 'public-content-list';

export const DEFAULT_CONTENT_PAGE_SIZE = 10;
export const MAX_CONTENT_PAGE_SIZE = 50;

/** The four weight-class slugs a standings row may carry. */
export type StandingsWeightClass = WeightClass;
