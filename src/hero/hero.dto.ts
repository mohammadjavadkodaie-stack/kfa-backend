import {
  BadRequestException,
  PayloadTooLargeException,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { z } from 'zod';

import {
  MAX_HERO_CTA_HREF_LENGTH,
  MAX_HERO_CTA_LABEL_LENGTH,
  MAX_HERO_IMAGE_BYTES,
  MAX_HERO_SLIDES,
  MAX_HERO_SUBTITLE_LENGTH,
  MAX_HERO_TITLE_LENGTH,
} from './hero.constants';

/**
 * The wire gates of the hero slides.
 *
 * Everything the panel sends is text a person typed, so it is validated with
 * strict objects - an unknown key is a 400, never a silently ignored one - and
 * then flattened: no control characters, no runs of whitespace, no leading or
 * trailing space. The text is stored as plain text and rendered as text by the
 * page, so it is not escaped here (escaping twice would print `&amp;`).
 *
 * The button of a slide is an internal path and nothing else. An admin chooses
 * it from the site's own pages, and the gate refuses anything that could leave
 * the site (`//host`, `javascript:`, a backslash trick) before it reaches a row.
 */

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/gu;
const WHITESPACE_RUN = /\s+/gu;

/** One line of plain text: control characters out, whitespace flattened, trimmed. */
export function cleanHeroText(value: string): string {
  return value.replace(CONTROL_CHARACTERS, ' ').replace(WHITESPACE_RUN, ' ').trim();
}

/** Whitespace, control characters and the backslash a browser may read as a slash. */
const UNSAFE_HREF = /[\s\\\u0000-\u001f\u007f-\u009f]/u;

/**
 * A site path such as `/ranking`, `/events#calendar` or `/`.
 *
 * The value has to begin with exactly one slash; a second one at the start would
 * make it a protocol-relative address, which points at another host. Nothing in
 * the string may be a backslash or whitespace, and an address that is a scheme
 * (`javascript:`, `data:`) cannot begin with a slash at all, so it never gets in.
 */
export function isSafeHeroHref(value: string): boolean {
  if (value.length === 0 || value.length > MAX_HERO_CTA_HREF_LENGTH) return false;
  if (!value.startsWith('/') || value.startsWith('//')) return false;
  if (UNSAFE_HREF.test(value)) return false;
  return true;
}

const textField = (max: number) => z.string().max(max);

const createFields = {
  title: textField(MAX_HERO_TITLE_LENGTH),
  subtitle: textField(MAX_HERO_SUBTITLE_LENGTH).nullable(),
  ctaLabel: textField(MAX_HERO_CTA_LABEL_LENGTH).nullable(),
  ctaHref: textField(MAX_HERO_CTA_HREF_LENGTH).nullable(),
  /** The moment the slide counts down to, as an ISO instant with an offset. */
  countdownAt: z.iso.datetime({ offset: true }).nullable(),
  enabled: z.boolean(),
} as const;

/** `POST /admin/hero/slides`: every field is declared, none may be missing. */
export const heroSlideCreateSchema = z.strictObject(createFields);

/** `PATCH /admin/hero/slides/:id`: only the keys present are changed. */
export const heroSlideUpdateSchema = z.strictObject({
  title: createFields.title.optional(),
  subtitle: createFields.subtitle.optional(),
  ctaLabel: createFields.ctaLabel.optional(),
  ctaHref: createFields.ctaHref.optional(),
  countdownAt: createFields.countdownAt.optional(),
  enabled: createFields.enabled.optional(),
});

/** `PUT /admin/hero/slides/order`: the complete list, in the new order. */
export const heroSlideOrderSchema = z.strictObject({
  ids: z.array(z.uuid()).min(1).max(MAX_HERO_SLIDES),
});

/** What one slide carries once the gate has normalised it. */
export interface HeroSlideInput {
  readonly title: string;
  readonly subtitle: string | null;
  readonly ctaLabel: string | null;
  readonly ctaHref: string | null;
  readonly countdownAt: Date | null;
  readonly enabled: boolean;
}

/** The same shape with "not sent" kept apart from "cleared". */
export type HeroSlidePatch = {
  readonly title?: string;
  readonly subtitle?: string | null;
  readonly ctaLabel?: string | null;
  readonly ctaHref?: string | null;
  readonly countdownAt?: Date | null;
  readonly enabled?: boolean;
};

/** Empty or blank optional text is stored as `null`, never as `''`. */
function optionalText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const cleaned = cleanHeroText(value);
  return cleaned === '' ? null : cleaned;
}

/**
 * A button needs both halves. A label without an address renders a button that
 * does nothing; an address without a label renders nothing a visitor would see.
 */
function assertCtaPair(label: string | null, href: string | null): void {
  if ((label === null) !== (href === null)) throw new BadRequestException();
  if (href !== null && !isSafeHeroHref(href)) throw new BadRequestException();
}

/** Parses a new slide; a blank title is the generic 400. */
export function parseHeroSlideCreate(body: unknown): HeroSlideInput {
  const parsed = heroSlideCreateSchema.safeParse(body ?? {});

  if (!parsed.success) throw new BadRequestException();

  const title = cleanHeroText(parsed.data.title);
  if (title.length === 0) throw new BadRequestException();

  const subtitle = optionalText(parsed.data.subtitle);
  const ctaLabel = optionalText(parsed.data.ctaLabel);
  const href = parsed.data.ctaHref?.trim() ?? null;
  const ctaHref = href === '' ? null : href;
  assertCtaPair(ctaLabel, ctaHref);

  return {
    title,
    subtitle,
    ctaLabel,
    ctaHref,
    countdownAt: parsed.data.countdownAt === null ? null : new Date(parsed.data.countdownAt),
    enabled: parsed.data.enabled,
  };
}

/**
 * Parses a partial edit. The button pair is checked against the stored row by
 * the service, because one half may be the half this request does not send.
 */
export function parseHeroSlideUpdate(body: unknown): HeroSlidePatch {
  const parsed = heroSlideUpdateSchema.safeParse(body ?? {});

  if (!parsed.success) throw new BadRequestException();

  const patch: {
    title?: string;
    subtitle?: string | null;
    ctaLabel?: string | null;
    ctaHref?: string | null;
    countdownAt?: Date | null;
    enabled?: boolean;
  } = {};

  if (parsed.data.title !== undefined) {
    const title = cleanHeroText(parsed.data.title);
    if (title.length === 0) throw new BadRequestException();
    patch.title = title;
  }

  if (parsed.data.subtitle !== undefined) patch.subtitle = optionalText(parsed.data.subtitle);

  if (parsed.data.ctaLabel !== undefined) patch.ctaLabel = optionalText(parsed.data.ctaLabel);

  if (parsed.data.ctaHref !== undefined) {
    const href = parsed.data.ctaHref?.trim() ?? null;
    if (href !== null && href !== '' && !isSafeHeroHref(href)) throw new BadRequestException();
    patch.ctaHref = href === '' ? null : href;
  }

  if (parsed.data.countdownAt !== undefined) {
    patch.countdownAt = parsed.data.countdownAt === null ? null : new Date(parsed.data.countdownAt);
  }

  if (parsed.data.enabled !== undefined) patch.enabled = parsed.data.enabled;

  if (Object.keys(patch).length === 0) throw new BadRequestException();

  return patch;
}

/** `PUT /admin/hero/slides/order`: a list of unique slide ids. */
export function parseHeroSlideOrder(body: unknown): string[] {
  const parsed = heroSlideOrderSchema.safeParse(body ?? {});

  if (!parsed.success) throw new BadRequestException();
  if (new Set(parsed.data.ids).size !== parsed.data.ids.length) throw new BadRequestException();

  return parsed.data.ids;
}

/** The path parameter of every slide route. */
export function parseHeroSlideId(value: string): string {
  const parsed = z.uuid().safeParse(value);

  if (!parsed.success) throw new BadRequestException();

  return parsed.data;
}

/** The only picture types a slide accepts, named as the column stores them. */
export type HeroImageType = 'image/jpeg' | 'image/png' | 'image/webp';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);
/** `RIFF`, four size bytes, then the `WEBP` form name. */
const WEBP_RIFF = Buffer.from('RIFF', 'latin1');
const WEBP_FORM = Buffer.from('WEBP', 'latin1');

/** The real type of the bytes; the declared header is never trusted. */
export function detectHeroImageType(bytes: Buffer): HeroImageType | null {
  if (bytes.length >= PNG_SIGNATURE.length && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return 'image/png';
  }

  if (bytes.length >= JPEG_SIGNATURE.length && bytes.subarray(0, 3).equals(JPEG_SIGNATURE)) {
    return 'image/jpeg';
  }

  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).equals(WEBP_RIFF) &&
    bytes.subarray(8, 12).equals(WEBP_FORM)
  ) {
    return 'image/webp';
  }

  return null;
}

export interface HeroImageUpload {
  readonly bytes: Buffer;
  readonly contentType: HeroImageType;
}

/**
 * The picture of one slide, read from the raw body: JPEG, PNG or WebP.
 *
 * The parser only buffers the two image types, so a request that arrives here
 * with a picture body has already been read; a JSON body is the generic 400. A
 * body whose declared type disagrees with its first bytes is a 422, exactly like
 * every other upload in the API.
 */
export function parseHeroImageBody(request: {
  body?: unknown;
  headers: Record<string, unknown>;
}): HeroImageUpload {
  const bytes = request.body;

  if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new BadRequestException();
  if (bytes.length > MAX_HERO_IMAGE_BYTES) throw new PayloadTooLargeException();

  const detected = detectHeroImageType(bytes);

  if (detected === null) throw new UnsupportedMediaTypeException();

  const declared = String(request.headers['content-type'] ?? '')
    .split(';')[0]
    ?.trim()
    .toLowerCase();

  if (declared !== undefined && declared !== '' && declared !== detected) {
    throw new UnprocessableEntityException();
  }

  return { bytes, contentType: detected };
}
