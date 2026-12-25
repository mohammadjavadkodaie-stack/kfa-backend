/**
 * The content languages of the site (stage 33).
 *
 * Every text an editor types is stored in Persian first - that is the text the
 * row itself carries and the language the site was written in. The other three
 * languages live in `content_translations`, one row per entity, language and
 * set of field texts, and a missing translation simply means "print the Persian
 * text", field by field.
 */

export const SITE_LANGUAGES = ['fa', 'en', 'tr', 'ar'] as const;
export type SiteLanguage = (typeof SITE_LANGUAGES)[number];

/** The languages a Persian text may be translated into; Persian is the base. */
export const OTHER_LANGUAGES = ['en', 'tr', 'ar'] as const;
export type OtherLanguage = (typeof OTHER_LANGUAGES)[number];

/** The longest text one translated field may hold, per entity and field. */
export interface TranslationFieldRule {
  readonly max: number;
}

/**
 * Every kind of content that carries text a reader sees, with the fields that
 * may be translated and the same caps the owning feature validates.
 *
 * The keys are the `entity_type` of `content_translations`. A type that is not
 * listed here can neither be written through the translation routes nor
 * overlaid on a public answer - the allowlist is the gate for both directions.
 */
export const TRANSLATION_ENTITIES = {
  /** Stage 22 resume facts: the headline and the belt printed next to the name. */
  athlete_profile: { bio: { max: 160 }, belt: { max: 30 } },
  /** Stage 31 career highlights: one line each. */
  athlete_highlight: { text: { max: 200 } },
  /** A competition result: the event name in the results table. */
  competition_result: { eventName: { max: 120 } },
  /** A home page hero slide. */
  hero_slide: { title: { max: 120 }, subtitle: { max: 160 }, ctaLabel: { max: 60 } },
  /** An archive video card. */
  archive_video: { title: { max: 160 }, description: { max: 2_000 } },
  /** A company card on the sponsors page. */
  company: { displayName: { max: 120 }, description: { max: 2_000 } },
  /** The season champion card: its one headline. */
  season_champion: { headline: { max: 120 } },
} as const satisfies Record<string, Record<string, TranslationFieldRule>>;

export type TranslationEntityType = keyof typeof TRANSLATION_ENTITIES;

export const TRANSLATION_ENTITY_TYPES = Object.keys(
  TRANSLATION_ENTITIES,
) as readonly TranslationEntityType[];

export function isTranslationEntityType(value: unknown): value is TranslationEntityType {
  return typeof value === 'string' && value in TRANSLATION_ENTITIES;
}

/** The translation this entity type allows for this field, or `undefined`. */
export function translationFieldRule(
  entityType: TranslationEntityType,
  field: string,
): TranslationFieldRule | undefined {
  const rules: Record<string, TranslationFieldRule> = TRANSLATION_ENTITIES[entityType];

  return rules[field];
}

/** The most items one admin list page returns. */
export const MAX_TRANSLATION_LIST = 50;
export const DEFAULT_TRANSLATION_LIST = 20;

/** The fixed entity id of the one season champion card. */
export const SEASON_CHAMPION_ENTITY_ID = 'slot-1';
