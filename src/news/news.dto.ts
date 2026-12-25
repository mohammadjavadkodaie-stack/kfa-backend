import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { z } from 'zod';

/**
 * The wire gate of the news routes (stage 28, body made optional in stage 34).
 *
 * A news item carries its text in four languages: each language has its own
 * title, summary and body column, so a reader of every locale reads a text the
 * editor wrote in that language. The Persian title is the one required text of
 * an item: the summary and the body are optional in every language and stay
 * `null` until filled - the public read then falls back to Persian, field by
 * field. A poster-only item is therefore a title and a picture with no body
 * text at all. Text is plain text only (the body may hold line breaks), and the
 * publishing day is a real calendar day (`YYYY-MM-DD`).
 */

export const NEWS_LANGUAGES = ['fa', 'en', 'tr', 'ar'] as const;
export type NewsLanguage = (typeof NEWS_LANGUAGES)[number];

export const DEFAULT_NEWS_PAGE_SIZE = 20;
export const MAX_NEWS_PAGE_SIZE = 50;

export const MAX_NEWS_TITLE_LENGTH = 200;
export const MAX_NEWS_SUMMARY_LENGTH = 500;
export const MAX_NEWS_BODY_LENGTH = 8_000;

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

/** A body may hold line breaks; every other control character is refused. */
function multiLine(maxLength: number) {
  return z
    .string()
    .trim()
    .min(1)
    .max(maxLength)
    .refine((value) => !NOT_PLAIN_MULTILINE.test(value));
}

/** `YYYY-MM-DD`, and a real calendar day: 2026-02-30 is not one. */
export const newsDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);

    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  })
  .transform((value) => new Date(`${value}T00:00:00.000Z`));

/** The suffix of every column of one language: `fa` -> `Fa`. */
function suffixOf(language: NewsLanguage): string {
  return language.charAt(0).toUpperCase() + language.slice(1);
}

/** The twelve text columns of one news item. */
export interface NewsTextColumns {
  readonly titleFa: string;
  readonly summaryFa: string | null;
  readonly bodyFa: string | null;
  readonly titleEn: string | null;
  readonly summaryEn: string | null;
  readonly bodyEn: string | null;
  readonly titleTr: string | null;
  readonly summaryTr: string | null;
  readonly bodyTr: string | null;
  readonly titleAr: string | null;
  readonly summaryAr: string | null;
  readonly bodyAr: string | null;
}

/** What a creation carries once the gate has parsed it. */
export interface NewsCreateInput extends NewsTextColumns {
  readonly publishedAt: Date;
}

/** Only the fields present are changed; the item keeps its id. */
export type NewsPatchInput = Partial<NewsCreateInput>;

function textShape(mode: 'create' | 'update'): Record<string, z.ZodTypeAny> {
  const shape: Record<string, z.ZodTypeAny> = {};

  for (const language of NEWS_LANGUAGES) {
    const suffix = suffixOf(language);
    const title = singleLine(MAX_NEWS_TITLE_LENGTH);
    const body = multiLine(MAX_NEWS_BODY_LENGTH);
    const summary = singleLine(MAX_NEWS_SUMMARY_LENGTH).nullable().optional();
    // Persian is the source text: the title is required on create, the summary
    // and the body are optional everywhere and a patch may clear them or set them.
    const persian = language === 'fa';

    shape[`title${suffix}`] = persian
      ? mode === 'create'
        ? title
        : title.optional()
      : title.nullable().optional();
    shape[`summary${suffix}`] = summary;
    shape[`body${suffix}`] = body.nullable().optional();
  }

  return shape;
}

/** `POST /admin/news`: the publishing day and the twelve text columns. */
export const newsCreateSchema = z.strictObject({
  publishedAt: newsDateSchema,
  ...textShape('create'),
});

/** `PATCH /admin/news/:id`: only the keys present are changed. */
export const newsUpdateSchema = z
  .strictObject({
    publishedAt: newsDateSchema.optional(),
    ...textShape('update'),
  })
  .refine((input) => Object.keys(input).length > 0);

/** Reads one column off the parsed record; a missing optional column is `null`. */
function textOf(parsed: Record<string, unknown>, key: string): string | null {
  const value = parsed[key];

  return typeof value === 'string' ? value : null;
}

export function parseNewsCreate(body: unknown): NewsCreateInput {
  const parsed = newsCreateSchema.safeParse(body ?? {});

  if (!parsed.success) throw new BadRequestException();

  const data = parsed.data as Record<string, unknown>;
  const titleFa = textOf(data, 'titleFa');
  const publishedAt = data['publishedAt'];

  if (titleFa === null || !(publishedAt instanceof Date)) {
    throw new BadRequestException();
  }

  return {
    publishedAt,
    titleFa,
    summaryFa: textOf(data, 'summaryFa'),
    bodyFa: textOf(data, 'bodyFa'),
    titleEn: textOf(data, 'titleEn'),
    summaryEn: textOf(data, 'summaryEn'),
    bodyEn: textOf(data, 'bodyEn'),
    titleTr: textOf(data, 'titleTr'),
    summaryTr: textOf(data, 'summaryTr'),
    bodyTr: textOf(data, 'bodyTr'),
    titleAr: textOf(data, 'titleAr'),
    summaryAr: textOf(data, 'summaryAr'),
    bodyAr: textOf(data, 'bodyAr'),
  };
}

export function parseNewsUpdate(body: unknown): NewsPatchInput {
  const parsed = newsUpdateSchema.safeParse(body ?? {});

  if (!parsed.success) throw new BadRequestException();

  const data = parsed.data as Record<string, unknown>;
  const patch: Record<string, unknown> = {};

  if (data['publishedAt'] !== undefined) patch['publishedAt'] = data['publishedAt'];

  for (const language of NEWS_LANGUAGES) {
    const suffix = suffixOf(language);

    for (const field of ['title', 'summary', 'body'] as const) {
      const key = `${field}${suffix}`;
      if (data[key] !== undefined) patch[key] = data[key];
    }
  }

  if (Object.keys(patch).length === 0) throw new BadRequestException();

  return patch as NewsPatchInput;
}

/** The wire gate for the public news reads. */
export const publicNewsQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(MAX_NEWS_PAGE_SIZE).default(DEFAULT_NEWS_PAGE_SIZE),
  /** The `id` of the last item of the previous page. */
  cursor: z.uuid().optional(),
  /** The reader's language; an omitted locale reads the Persian text. */
  locale: z.enum(NEWS_LANGUAGES).default('fa'),
});

export type PublicNewsQuery = z.infer<typeof publicNewsQuerySchema>;

export function parsePublicNewsQuery(query: unknown): PublicNewsQuery {
  const parsed = publicNewsQuerySchema.safeParse(query ?? {});

  if (!parsed.success) throw new BadRequestException();

  return parsed.data;
}

/** The public single read takes the locale only. */
export const publicNewsItemQuerySchema = z.strictObject({
  locale: z.enum(NEWS_LANGUAGES).default('fa'),
});

export function parsePublicNewsItemQuery(query: unknown): { locale: NewsLanguage } {
  const parsed = publicNewsItemQuerySchema.safeParse(query ?? {});

  if (!parsed.success) throw new BadRequestException();

  return parsed.data;
}

/** A path id that is not a uuid is answered as a 404, never as a 400. */
export function isNewsId(value: unknown): value is string {
  return typeof value === 'string' && z.uuid().safeParse(value).success;
}

/** `GET /admin/news?limit=&cursor=`: a misspelled parameter is the generic 400. */
export class NewsListQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_NEWS_PAGE_SIZE)
  limit?: number;

  /** The `id` of the last item of the previous page. */
  @IsOptional()
  @IsUUID()
  cursor?: string;
}

/** The path parameter of the update, delete and image routes. */
export class NewsParamsDto {
  @IsUUID()
  id!: string;
}
