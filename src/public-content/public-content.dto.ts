import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

import {
  DEFAULT_CONTENT_PAGE_SIZE,
  MAX_CONTENT_PAGE_SIZE,
  STANDINGS_AGE_GROUPS,
  STANDINGS_GENDERS,
  STANDINGS_WEIGHT_CLASSES,
} from './public-content.constants';

/**
 * The wire gates of the public content routes (stage 24).
 *
 * Every query is a `strictObject`: an unknown or repeated key is the generic 400
 * before a rate-limit counter is spent, and every page size is hard-capped so an
 * anonymous caller never chooses how much leaves the server in one response.
 */
const pageSize = z.coerce
  .number()
  .int()
  .min(1)
  .max(MAX_CONTENT_PAGE_SIZE)
  .default(DEFAULT_CONTENT_PAGE_SIZE);

/** A name search: trimmed, capped, and blank means "no search". */
const search = z
  .string()
  .max(50)
  .transform((value) => value.trim())
  .transform((value) => (value === '' ? undefined : value))
  .optional();

const weightClass = z.enum(STANDINGS_WEIGHT_CLASSES).optional();
const gender = z.enum(STANDINGS_GENDERS).optional();
const ageGroup = z.enum(STANDINGS_AGE_GROUPS).optional();

/** `GET /public/events?status=&limit=&cursor=` */
export const publicEventsQuerySchema = z.strictObject({
  status: z.enum(['OPEN', 'FULL']).optional(),
  limit: pageSize,
  /** The id of the last item of the previous page. */
  cursor: z.uuid().optional(),
});
export type PublicEventsQuery = z.infer<typeof publicEventsQuerySchema>;

/** `GET /public/standings?weightClass=&ageGroup=&gender=&q=&page=&pageSize=` */
export const publicStandingsQuerySchema = z.strictObject({
  weightClass,
  ageGroup,
  gender,
  q: search,
  page: z.coerce.number().int().min(1).default(1),
  pageSize,
});
export type PublicStandingsQuery = z.infer<typeof publicStandingsQuerySchema>;

/** `GET /public/athletes?q=&country=&weightClass=&gender=&limit=&cursor=` */
export const publicAthletesQuerySchema = z.strictObject({
  q: search,
  /** ISO 3166-1 alpha-2, uppercase. */
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .optional(),
  weightClass,
  gender,
  limit: pageSize,
  /** The `athleteProfileId` of the last item of the previous page. */
  cursor: z.uuid().optional(),
});
export type PublicAthletesQuery = z.infer<typeof publicAthletesQuerySchema>;

function parse<T>(schema: z.ZodType<T>, query: unknown): T {
  const parsed = schema.safeParse(query ?? {});

  if (!parsed.success) throw new BadRequestException();

  return parsed.data;
}

export function parsePublicEventsQuery(query: unknown): PublicEventsQuery {
  return parse(publicEventsQuerySchema, query);
}

export function parsePublicStandingsQuery(query: unknown): PublicStandingsQuery {
  return parse(publicStandingsQuerySchema, query);
}

export function parsePublicAthletesQuery(query: unknown): PublicAthletesQuery {
  return parse(publicAthletesQuerySchema, query);
}
