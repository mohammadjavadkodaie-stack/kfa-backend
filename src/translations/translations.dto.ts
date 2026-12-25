import { BadRequestException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';

import {
  DEFAULT_TRANSLATION_LIST,
  MAX_TRANSLATION_LIST,
  OTHER_LANGUAGES,
  SITE_LANGUAGES,
  TRANSLATION_ENTITIES,
  isTranslationEntityType,
  translationFieldRule,
  type OtherLanguage,
  type SiteLanguage,
  type TranslationEntityType,
} from './translations.constants';

/**
 * The wire gates of the translation routes (stage 33).
 *
 * A write is the complete translation set of one entity: all three languages,
 * each an object of the fields the entity type allows. An unknown language, an
 * unknown field, a control character or the two tag brackets is the generic
 * 400, and a value longer than the field's own cap is refused here - the
 * translated text has to fit where the Persian text fits, so a translation can
 * never break a card that the Persian original fits.
 *
 * An empty string is how an editor clears one field: it is dropped from the
 * stored object instead of being saved as a blank line over the Persian text.
 */

/** Control characters and the two tag brackets: a translated field is one plain line. */
const NOT_PLAIN_TEXT = /[\u0000-\u001f\u007f<>]/;

/** `entityType` path segment: only the types the site knows, anything else is 404. */
export function parseTranslationEntityType(value: unknown): TranslationEntityType {
  if (!isTranslationEntityType(value)) throw new NotFoundException();

  return value;
}

/** `entityId` path segment: uuid, slug or slot, never empty and never long. */
export const ENTITY_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;

export function parseEntityId(value: unknown): string {
  if (typeof value !== 'string' || !ENTITY_ID_PATTERN.test(value)) throw new NotFoundException();

  return value;
}

/** One language of a write, already trimmed and with cleared fields dropped. */
export type TranslationLanguageInput = Readonly<Record<string, string>>;

export interface TranslationWriteInput {
  readonly languages: Readonly<Partial<Record<OtherLanguage, TranslationLanguageInput>>>;
}

/** One stored field text: trimmed, bounded, plain. */
function textProblem(value: string, max: number): boolean {
  return value.length === 0 || value.length > max || NOT_PLAIN_TEXT.test(value);
}

const writeSchema = z.strictObject({
  translations: z.strictObject({
    en: z.record(z.string(), z.string()).optional(),
    tr: z.record(z.string(), z.string()).optional(),
    ar: z.record(z.string(), z.string()).optional(),
  }),
});

/** `PUT /admin/translations/:entityType/:entityId` and `PUT /athlete/translations`. */
export function parseTranslationWrite(
  entityType: TranslationEntityType,
  body: unknown,
): TranslationWriteInput {
  const parsed = writeSchema.safeParse(body ?? {});

  if (!parsed.success) throw new BadRequestException();

  const languages: Partial<Record<OtherLanguage, TranslationLanguageInput>> = {};

  for (const language of OTHER_LANGUAGES) {
    const raw = parsed.data.translations[language];

    if (raw === undefined) continue;

    const texts: Record<string, string> = {};

    for (const [field, value] of Object.entries(raw)) {
      const rule = translationFieldRule(entityType, field);

      if (rule === undefined) throw new BadRequestException();

      const trimmed = value.trim();

      // An empty field clears the translation; nothing is stored for it.
      if (trimmed === '') continue;

      if (textProblem(trimmed, rule.max)) throw new BadRequestException();

      texts[field] = trimmed;
    }

    languages[language] = texts;
  }

  return { languages };
}

/** The fields one entity type may translate, in the order the panel prints them. */
export function translationFields(entityType: TranslationEntityType): readonly string[] {
  return Object.keys(TRANSLATION_ENTITIES[entityType]);
}

/** `GET /public/...?locale=`: the reader's language, Persian when absent. */
export const siteLanguageSchema = z.enum(SITE_LANGUAGES).default('fa');

export const publicLocaleQuerySchema = z.strictObject({ locale: siteLanguageSchema });

export function parsePublicLocaleQuery(query: unknown): { locale: SiteLanguage } {
  const parsed = publicLocaleQuerySchema.safeParse(query ?? {});

  if (!parsed.success) throw new BadRequestException();

  return parsed.data;
}

/** `GET /admin/translations/:entityType?q=&limit=&cursor=`. */
export const translationListQuerySchema = z.strictObject({
  q: z
    .string()
    .max(50)
    .transform((value) => value.trim())
    .transform((value) => (value === '' ? undefined : value))
    .optional(),
  limit: z.coerce.number().int().min(1).max(MAX_TRANSLATION_LIST).default(DEFAULT_TRANSLATION_LIST),
  /** The `entity_id` of the last item of the previous page. */
  cursor: z.string().regex(ENTITY_ID_PATTERN).optional(),
});

export type TranslationListQuery = z.infer<typeof translationListQuerySchema>;

export function parseTranslationListQuery(query: unknown): TranslationListQuery {
  const parsed = translationListQuerySchema.safeParse(query ?? {});

  if (!parsed.success) throw new BadRequestException();

  return parsed.data;
}
