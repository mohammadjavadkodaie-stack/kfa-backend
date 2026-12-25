import type { TranslationEntityType } from './translations.constants';

/**
 * Where the translatable content of one entity type is read from (stage 33).
 *
 * A translation hangs on an entity by `(entity_type, entity_id)`; this seam is
 * the one place that knows which table that id lives in and which Persian texts
 * the entity actually holds today. The panel lists through it and reads one item
 * through it, so an id that does not exist (or an unpublished profile, or a
 * retired company) is answered exactly like an unknown one.
 */

/** DI token so the Prisma implementation can be swapped in tests. */
export const TRANSLATION_SOURCE = Symbol('TRANSLATION_SOURCE');

/** One translatable entity, with the Persian text it carries right now. */
export interface TranslationSourceItem {
  readonly id: string;
  /** The Persian headline the panel lists the item under. */
  readonly label: string;
  /** Where the item lives, e.g. the athlete of a highlight; `null` when it is the headline itself. */
  readonly context: string | null;
  /** The Persian text of every translatable field the entity has filled. */
  readonly base: Readonly<Record<string, string>>;
}

export interface TranslationSourcePage {
  readonly items: readonly TranslationSourceItem[];
  readonly nextCursor: string | null;
}

export interface TranslationSource {
  list(
    entityType: TranslationEntityType,
    query: { readonly q?: string; readonly limit: number; readonly cursor?: string },
  ): Promise<TranslationSourcePage>;
  /** One item, or `null` when its id names no live entity of that type. */
  find(entityType: TranslationEntityType, entityId: string): Promise<TranslationSourceItem | null>;
  /** The approved profile of one account, for the athlete's own translation form. */
  findProfileForUser(userId: string): Promise<TranslationSourceItem | null>;
}
