import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { z } from 'zod';
import { parseYoutubeVideoId } from '../live/live.dto';
import { SITE_LANGUAGES } from '../translations/translations.constants';

/**
 * The wire gate of the archive routes (stage 27).
 *
 * The panel pastes a YouTube link exactly like the live switch does: the bare
 * eleven character id, a `watch?v=…` link, a `youtu.be/…` link or a `/live/`,
 * `/embed/` or `/shorts/` link. Only the id is stored, so a link to another site
 * can never reach a page. Text is plain text only, and the event date is a real
 * calendar day (`YYYY-MM-DD`).
 */

export const DEFAULT_ARCHIVE_PAGE_SIZE = 20;
export const MAX_ARCHIVE_PAGE_SIZE = 50;

export const MAX_ARCHIVE_TITLE_LENGTH = 160;
export const MAX_ARCHIVE_DESCRIPTION_LENGTH = 2_000;
export const MAX_ARCHIVE_LINK_LENGTH = 2_048;

/** Control characters (tab and newline included) and the two tag brackets. */
const NOT_PLAIN_TEXT = /[\u0000-\u001f\u007f<>]/;

function plainText(maxLength: number) {
  return z
    .string()
    .trim()
    .min(1)
    .max(maxLength)
    .refine((value) => !NOT_PLAIN_TEXT.test(value));
}

const descriptionSchema = plainText(MAX_ARCHIVE_DESCRIPTION_LENGTH).nullable().optional();

/** The pasted link: any YouTube video address the live switch accepts. */
const videoUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_ARCHIVE_LINK_LENGTH)
  .refine((value) => parseYoutubeVideoId(value) !== null);

/** `YYYY-MM-DD`, and a real calendar day: 2026-02-30 is not one. */
export const archiveDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);

    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  })
  .transform((value) => new Date(`${value}T00:00:00.000Z`));

/** `POST /admin/archive`: every field is declared, none may be missing. */
export const archiveCreateSchema = z.strictObject({
  title: plainText(MAX_ARCHIVE_TITLE_LENGTH),
  description: descriptionSchema,
  videoUrl: videoUrlSchema,
  eventDate: archiveDateSchema,
});

/** What one new archive row carries once the gate has parsed it. */
export interface ArchiveVideoInput {
  readonly title: string;
  readonly description: string | null;
  readonly videoId: string;
  readonly eventDate: Date;
}

export function parseArchiveCreate(body: unknown): ArchiveVideoInput {
  const parsed = archiveCreateSchema.safeParse(body ?? {});

  if (!parsed.success) throw new BadRequestException();

  const videoId = parseYoutubeVideoId(parsed.data.videoUrl);

  if (videoId === null) throw new BadRequestException();

  return {
    title: parsed.data.title,
    description: parsed.data.description ?? null,
    videoId,
    eventDate: parsed.data.eventDate,
  };
}

/** `PATCH /admin/archive/:id`: only the keys present are changed. */
export const archiveUpdateSchema = z
  .strictObject({
    title: plainText(MAX_ARCHIVE_TITLE_LENGTH).optional(),
    description: descriptionSchema,
    videoUrl: videoUrlSchema.optional(),
    eventDate: archiveDateSchema.optional(),
  })
  .refine((input) => Object.keys(input).length > 0);

/** The same shape with "not sent" kept apart from "cleared". */
export interface ArchiveVideoPatchInput {
  readonly title?: string;
  readonly description?: string | null;
  readonly videoId?: string;
  readonly eventDate?: Date;
}

export function parseArchiveUpdate(body: unknown): ArchiveVideoPatchInput {
  const parsed = archiveUpdateSchema.safeParse(body ?? {});

  if (!parsed.success) throw new BadRequestException();

  const patch: {
    title?: string;
    description?: string | null;
    videoId?: string;
    eventDate?: Date;
  } = {};

  if (parsed.data.title !== undefined) patch.title = parsed.data.title;

  if (parsed.data.description !== undefined) patch.description = parsed.data.description;

  if (parsed.data.videoUrl !== undefined) {
    const videoId = parseYoutubeVideoId(parsed.data.videoUrl);

    if (videoId === null) throw new BadRequestException();

    patch.videoId = videoId;
  }

  if (parsed.data.eventDate !== undefined) patch.eventDate = parsed.data.eventDate;

  return patch;
}

/** The wire gate for the public archive reads. */
export const publicArchiveQuerySchema = z.strictObject({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_ARCHIVE_PAGE_SIZE)
    .default(DEFAULT_ARCHIVE_PAGE_SIZE),
  /** The `id` of the last video of the previous page. */
  cursor: z.uuid().optional(),
  /** Stage 33: the reader's language; Persian when absent. */
  locale: z.enum(SITE_LANGUAGES).default('fa'),
});

export type PublicArchiveQuery = z.infer<typeof publicArchiveQuerySchema>;

/** `GET /public/archive/:id?locale=`: the one video read takes the language alone. */
export const publicArchiveReadQuerySchema = z.strictObject({
  locale: z.enum(SITE_LANGUAGES).default('fa'),
});

export function parsePublicArchiveReadQuery(query: unknown): { locale: 'fa' | 'en' | 'tr' | 'ar' } {
  const parsed = publicArchiveReadQuerySchema.safeParse(query ?? {});

  if (!parsed.success) throw new BadRequestException();

  return parsed.data;
}

export function parsePublicArchiveQuery(query: unknown): PublicArchiveQuery {
  const parsed = publicArchiveQuerySchema.safeParse(query ?? {});

  if (!parsed.success) throw new BadRequestException();

  return parsed.data;
}

/** A path id that is not a uuid is answered as a 404, never as a 400. */
export function isArchiveId(value: unknown): value is string {
  return typeof value === 'string' && z.uuid().safeParse(value).success;
}

/** `GET /admin/archive?limit=&cursor=`: a misspelled parameter is the generic 400. */
export class ArchiveListQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_ARCHIVE_PAGE_SIZE)
  limit?: number;

  /** The `id` of the last video of the previous page. */
  @IsOptional()
  @IsUUID()
  cursor?: string;
}

/** The path parameter of the update and delete routes. */
export class ArchiveParamsDto {
  @IsUUID()
  id!: string;
}
