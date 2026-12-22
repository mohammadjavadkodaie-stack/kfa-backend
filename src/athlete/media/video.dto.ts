import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { sanitizeCaption } from '../photos/profile-photo.dto';
import {
  MAX_COMMENT_LENGTH,
  MAX_VIDEO_CAPTION_LENGTH,
  VIDEO_CONTENT_TYPES,
  type VideoContentType,
} from './media.constants';

/**
 * The wire gates for athlete media: a caption, a comment, a report, a cursor.
 *
 * Every text is escaped here, on the way in, exactly like a photo caption - the
 * page then renders plain text and no stored value can carry a tag. Lengths are
 * checked before escaping, so 200 `&` characters still fit.
 */

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/gu;
const WHITESPACE_RUN = /\s+/gu;
const HTML_ESCAPES: Readonly<Record<string, string>> = Object.freeze({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&#34;',
  "'": '&#39;',
});

export function sanitizeMediaText(raw: string): string {
  const collapsed = raw
    .replace(/\r\n?/gu, '\n')
    .replace(CONTROL_CHARACTERS, ' ')
    .replace(WHITESPACE_RUN, ' ')
    .trim();

  return collapsed.replace(/[&<>"']/gu, (character) => HTML_ESCAPES[character] ?? character);
}

const captionSchema = z
  .string()
  .trim()
  .max(MAX_VIDEO_CAPTION_LENGTH)
  .optional()
  .transform((value) => {
    if (value === undefined || value.length === 0) return null;

    const sanitized = sanitizeMediaText(value);

    return sanitized.length === 0 ? null : sanitized;
  });

/** `POST /athlete/profile/videos?caption=...`: the clip itself is the raw body. */
export const videoUploadQuerySchema = z.strictObject({ caption: captionSchema });

export function parseVideoUploadQuery(query: unknown): { caption: string | null } {
  const result = videoUploadQuerySchema.safeParse(query ?? {});

  if (!result.success) throw new BadRequestException();

  return result.data;
}

/** The two containers the raw parser reads; ffprobe decides the truth. */
export function parseClaimedVideoType(header: unknown): VideoContentType {
  if (typeof header !== 'string') throw new BadRequestException();

  const essence = header.split(';')[0]?.trim().toLowerCase();
  const known = VIDEO_CONTENT_TYPES.find((type) => type === essence);

  if (known === undefined) throw new BadRequestException();

  return known;
}

/** A short cursor page: the id of the previous page's last row. */
export const pageQuerySchema = z.strictObject({
  cursor: z.uuid().optional(),
});

export function parsePageQuery(query: unknown): { cursor?: string } {
  const result = pageQuerySchema.safeParse(query ?? {});

  if (!result.success) throw new BadRequestException();

  return result.data;
}

const commentSchema = z.strictObject({
  body: z
    .string()
    .trim()
    .min(1)
    .max(MAX_COMMENT_LENGTH)
    .transform((value) => sanitizeMediaText(value)),
});

export function parseCommentBody(value: unknown): string {
  const result = commentSchema.safeParse(value);

  if (!result.success) throw new BadRequestException();

  const body = result.data.body;

  if (body.length === 0) throw new BadRequestException();

  return body;
}

export const reportReasons = ['SPAM', 'ABUSE', 'NUDITY', 'OTHER'] as const;
export type ReportReason = (typeof reportReasons)[number];

const reportSchema = z.strictObject({
  reason: z.enum(reportReasons),
  note: z
    .string()
    .trim()
    .max(200)
    .optional()
    .transform((value) =>
      value === undefined || value.length === 0 ? null : sanitizeMediaText(value),
    ),
});

export function parseReportBody(value: unknown): { reason: ReportReason; note: string | null } {
  const result = reportSchema.safeParse(value);

  if (!result.success) throw new BadRequestException();

  return result.data;
}

const rulesAcceptanceSchema = z.strictObject({
  version: z.number().int().min(1).max(1000),
  /** "Don't show this again": stored per account and per version. */
  hide: z.boolean().optional(),
});

export function parseRulesAcceptance(value: unknown): { version: number; hide: boolean } {
  const result = rulesAcceptanceSchema.safeParse(value);

  if (!result.success) throw new BadRequestException();

  return { version: result.data.version, hide: result.data.hide === true };
}

const rejectionSchema = z.strictObject({
  // Required, and a real sentence: the reviewer has to say why.
  reason: z
    .string()
    .trim()
    .min(3)
    .max(300)
    .transform((value) => sanitizeMediaText(value)),
});

export function parseRejectionReason(value: unknown): string {
  const result = rejectionSchema.safeParse(value);

  if (!result.success) throw new BadRequestException();

  return result.data.reason;
}

const takedownSchema = z.strictObject({
  reason: z
    .string()
    .trim()
    .max(300)
    .optional()
    .transform((value) =>
      value === undefined || value.length === 0 ? null : sanitizeMediaText(value),
    ),
});

export function parseTakedownReason(value: unknown): string | null {
  const result = takedownSchema.safeParse(value ?? {});

  if (!result.success) throw new BadRequestException();

  return result.data.reason;
}
