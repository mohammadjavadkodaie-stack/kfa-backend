import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { NATIONAL_ID_MAX_DIGITS } from './membership.constants';
import { parseNationalId } from './national-id';

/**
 * The wire gates of the card feature. Every body is parsed by zod, because the
 * global validation pipe only knows the DTO classes and these routes take plain
 * objects; nothing a caller sends reaches a service unparsed.
 */

/** `{ nationalId: "0012345678" }` - digits only, see `parseNationalId`. */
const nationalIdSchema = z.strictObject({
  nationalId: z
    .string()
    .trim()
    .min(1)
    .max(NATIONAL_ID_MAX_DIGITS + 8),
});

export function parseNationalIdBody(body: unknown): { readonly nationalId: string } {
  const parsed = nationalIdSchema.safeParse(body ?? {});

  if (!parsed.success) throw new BadRequestException();

  const nationalId = parseNationalId(parsed.data.nationalId);

  if (nationalId === null) throw new BadRequestException();

  return { nationalId };
}

/** `{ title, startsOn, endsOn }` for one competition period. */
const periodSchema = z
  .strictObject({
    title: z.string().trim().min(2).max(120),
    startsOn: z.iso.date(),
    endsOn: z.iso.date(),
  })
  .refine((value) => value.endsOn >= value.startsOn, {
    message: 'endsOn must not be before startsOn',
    path: ['endsOn'],
  });

export interface PeriodInput {
  readonly title: string;
  readonly startsOn: string;
  readonly endsOn: string;
}

export function parsePeriodBody(body: unknown): PeriodInput {
  const parsed = periodSchema.safeParse(body ?? {});

  if (!parsed.success) throw new BadRequestException();

  return { title: parsed.data.title, startsOn: parsed.data.startsOn, endsOn: parsed.data.endsOn };
}

/** `{ reason }` for a revocation; the reason lands in the audit row only. */
const revokeSchema = z.strictObject({ reason: z.string().trim().min(2).max(300) });

export function parseRevokeBody(body: unknown): { readonly reason: string } {
  const parsed = revokeSchema.safeParse(body ?? {});

  if (!parsed.success) throw new BadRequestException();

  return { reason: parsed.data.reason };
}

/** A code as it comes back from a card: `ABCD-2345-EFGH` or bare. */
export function parseCardCode(value: string): string | null {
  // Dashes and spaces are only separators (a printed code has neither in its
  // alphabet), so a code typed from the card is read the same way.
  const compact = value.toUpperCase().replace(/[-\s]/gu, '');

  if (!/^[0-9A-HJKMNP-TV-Z]{12}$/u.test(compact)) return null;

  return `${compact.slice(0, 4)}-${compact.slice(4, 8)}-${compact.slice(8, 12)}`;
}

/** The only id shape the panel routes accept. */
const uuidSchema = z.uuid();

export function parseMembershipId(value: string): string {
  const parsed = uuidSchema.safeParse(value);

  if (!parsed.success) throw new BadRequestException();

  return parsed.data;
}
