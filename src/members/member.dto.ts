import { BadRequestException } from '@nestjs/common';
import { IsUUID } from 'class-validator';
import { z } from 'zod';

/**
 * The wire gate of the member routes (stage 30).
 *
 * A member of the KFA board carries their name, a display order and the role
 * in four languages; a biography is optional in every language and only the
 * president wrote one. `roleFa` is required and the other three role columns
 * are optional - the public read falls back to Persian, field by field. Text is
 * plain text only (a biography may hold line breaks).
 */

export const MEMBER_LANGUAGES = ['fa', 'en', 'tr', 'ar'] as const;
export type MemberLanguage = (typeof MEMBER_LANGUAGES)[number];

/** The board is small: one page holds every member the list may ever show. */
export const MAX_MEMBERS = 100;

export const MAX_MEMBER_NAME_LENGTH = 120;
export const MAX_MEMBER_ROLE_LENGTH = 120;
export const MAX_MEMBER_BIO_LENGTH = 4_000;
export const MAX_MEMBER_POSITION = 9_999;

/** Control characters and the two tag brackets; a line break is not one here. */
const NOT_PLAIN_MULTILINE = /[\u0000-\u0009\u000b-\u001f\u007f<>]/;
/** The same rule for a single line: a line break is refused too. */
const NOT_PLAIN_LINE = /[\u0000-\u001f\u007f<>]/;

/** One line of plain text: trimmed, bounded, no control characters. */
function singleLine(maxLength: number) {
  return z
    .string()
    .trim()
    .min(1)
    .max(maxLength)
    .refine((value) => !NOT_PLAIN_LINE.test(value));
}

/** A biography may hold line breaks; every other control character is refused. */
function multiLine(maxLength: number) {
  return z
    .string()
    .trim()
    .min(1)
    .max(maxLength)
    .refine((value) => !NOT_PLAIN_MULTILINE.test(value));
}

/** The suffix of every column of one language: `fa` -> `Fa`. */
function suffixOf(language: MemberLanguage): string {
  return language.charAt(0).toUpperCase() + language.slice(1);
}

/** The eight text columns of one member. */
export interface MemberTextColumns {
  readonly roleFa: string;
  readonly roleEn: string | null;
  readonly roleTr: string | null;
  readonly roleAr: string | null;
  readonly bioFa: string | null;
  readonly bioEn: string | null;
  readonly bioTr: string | null;
  readonly bioAr: string | null;
}

/** What a creation carries once the gate has parsed it. */
export interface MemberCreateInput extends MemberTextColumns {
  readonly fullName: string;
  readonly position: number;
}

/** Only the fields present are changed; the member keeps its id. */
export type MemberPatchInput = Partial<MemberCreateInput>;

function textShape(mode: 'create' | 'update'): Record<string, z.ZodTypeAny> {
  const shape: Record<string, z.ZodTypeAny> = {};

  for (const language of MEMBER_LANGUAGES) {
    const suffix = suffixOf(language);
    const role = singleLine(MAX_MEMBER_ROLE_LENGTH);
    const bio = multiLine(MAX_MEMBER_BIO_LENGTH).nullable().optional();
    // Persian is the source text: required on create, never cleared by a patch.
    const persian = language === 'fa';

    shape[`role${suffix}`] = persian
      ? mode === 'create'
        ? role
        : role.optional()
      : role.nullable().optional();
    shape[`bio${suffix}`] = bio;
  }

  return shape;
}

/** `POST /admin/members`: the name, the order and the eight text columns. */
export const memberCreateSchema = z.strictObject({
  fullName: singleLine(MAX_MEMBER_NAME_LENGTH),
  position: z.number().int().min(0).max(MAX_MEMBER_POSITION).optional(),
  ...textShape('create'),
});

/** `PATCH /admin/members/:id`: only the keys present are changed. */
export const memberUpdateSchema = z
  .strictObject({
    fullName: singleLine(MAX_MEMBER_NAME_LENGTH).optional(),
    position: z.number().int().min(0).max(MAX_MEMBER_POSITION).optional(),
    ...textShape('update'),
  })
  .refine((input) => Object.keys(input).length > 0);

/** Reads one column off the parsed record; a missing optional column is `null`. */
function textOf(parsed: Record<string, unknown>, key: string): string | null {
  const value = parsed[key];

  return typeof value === 'string' ? value : null;
}

export function parseMemberCreate(body: unknown): MemberCreateInput {
  const parsed = memberCreateSchema.safeParse(body ?? {});

  if (!parsed.success) throw new BadRequestException();

  const data = parsed.data as Record<string, unknown>;
  const fullName = textOf(data, 'fullName');
  const roleFa = textOf(data, 'roleFa');
  const position = data['position'];

  if (fullName === null || roleFa === null) throw new BadRequestException();

  return {
    fullName,
    position: typeof position === 'number' ? position : 0,
    roleFa,
    roleEn: textOf(data, 'roleEn'),
    roleTr: textOf(data, 'roleTr'),
    roleAr: textOf(data, 'roleAr'),
    bioFa: textOf(data, 'bioFa'),
    bioEn: textOf(data, 'bioEn'),
    bioTr: textOf(data, 'bioTr'),
    bioAr: textOf(data, 'bioAr'),
  };
}

export function parseMemberUpdate(body: unknown): MemberPatchInput {
  const parsed = memberUpdateSchema.safeParse(body ?? {});

  if (!parsed.success) throw new BadRequestException();

  const data = parsed.data as Record<string, unknown>;
  const patch: Record<string, unknown> = {};

  if (data['fullName'] !== undefined) patch['fullName'] = data['fullName'];
  if (data['position'] !== undefined) patch['position'] = data['position'];

  for (const language of MEMBER_LANGUAGES) {
    const suffix = suffixOf(language);

    for (const field of ['role', 'bio'] as const) {
      const key = `${field}${suffix}`;
      if (data[key] !== undefined) patch[key] = data[key];
    }
  }

  if (Object.keys(patch).length === 0) throw new BadRequestException();

  return patch as MemberPatchInput;
}

/** The wire gate for the public member reads: the reader's language only. */
export const publicMemberQuerySchema = z.strictObject({
  locale: z.enum(MEMBER_LANGUAGES).default('fa'),
});

export type PublicMemberQuery = z.infer<typeof publicMemberQuerySchema>;

export function parsePublicMemberQuery(query: unknown): PublicMemberQuery {
  const parsed = publicMemberQuerySchema.safeParse(query ?? {});

  if (!parsed.success) throw new BadRequestException();

  return parsed.data;
}

/** A path id that is not a uuid is answered as a 404, never as a 400. */
export function isMemberId(value: unknown): value is string {
  return typeof value === 'string' && z.uuid().safeParse(value).success;
}

/** The path parameter of the read, update, delete and portrait routes. */
export class MemberParamsDto {
  @IsUUID()
  id!: string;
}
