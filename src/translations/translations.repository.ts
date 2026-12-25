import type { Prisma } from '@prisma/client';

import type { OtherLanguage } from './translations.constants';

/**
 * The storage seam of the translated texts (stage 33).
 *
 * One row holds the texts of ONE language for ONE entity, keyed by
 * `(entity_type, entity_id, locale)`. The row stores an object of
 * `field -> text`; only the fields the entity type allows ever reach it (the
 * service validates the shape before calling here). Replacing an entity's
 * translations replaces all three languages in one transaction, so a half-saved
 * edit cannot exist.
 */

/** DI token so the Prisma implementation can be swapped in tests. */
export const CONTENT_TRANSLATION_REPOSITORY = Symbol('CONTENT_TRANSLATION_REPOSITORY');

/** One stored language of one entity. */
export interface ContentTranslationRow {
  readonly entityType: string;
  readonly entityId: string;
  readonly locale: OtherLanguage;
  readonly texts: Readonly<Record<string, string>>;
  readonly updatedById: string | null;
  readonly updatedAt: Date;
}

export interface ContentTranslationRepository {
  /** Every stored language of one entity, English first. */
  findForEntity(entityType: string, entityId: string): Promise<ContentTranslationRow[]>;

  /** The one language of many entities; ids without a row are simply absent. */
  listForEntities(
    entityType: string,
    entityIds: readonly string[],
    locale: OtherLanguage,
  ): Promise<ContentTranslationRow[]>;

  /**
   * Replaces the whole translation set of one entity: rows for the languages
   * that have texts are written, the others are deleted, and nothing else
   * changes. One transaction, so a reader never sees two languages of two
   * different edits.
   */
  replaceForEntity(
    entityType: string,
    entityId: string,
    rows: readonly { readonly locale: OtherLanguage; readonly texts: Record<string, string> }[],
    updatedById: string | null,
    tx?: Prisma.TransactionClient,
  ): Promise<void>;
}
