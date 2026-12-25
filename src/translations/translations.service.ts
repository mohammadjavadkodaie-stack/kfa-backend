import { Inject, Injectable, NotFoundException } from '@nestjs/common';

import {
  OTHER_LANGUAGES,
  type OtherLanguage,
  type SiteLanguage,
  type TranslationEntityType,
} from './translations.constants';
import { translationFields, type TranslationWriteInput } from './translations.dto';
import type {
  ContentTranslationRepository,
  ContentTranslationRow,
} from './translations.repository';
import { CONTENT_TRANSLATION_REPOSITORY } from './translations.repository';
import type { TranslationSourceItem } from './translation-sources';
import { TRANSLATION_SOURCE, type TranslationSource } from './translation-sources';

/**
 * The texts an editor may type in English, Turkish and Arabic (stage 33).
 *
 * The Persian text stays where it always lived - in the row of its own feature -
 * and these routes only carry the other three languages. A translation is
 * optional, field by field: a missing field simply reads as its Persian text,
 * so a half-translated card never shows a hole.
 *
 * Two callers share the store:
 *
 * - the admin panel translates any content the site prints (athletes, their
 *   highlights and results, hero slides, archive videos, companies and the
 *   season champion card);
 * - an athlete translates the public resume facts of their own profile (the
 *   headline and the belt), addressed by the verified session and never by an id.
 */

/** One language map of one entity: field -> text. */
export type TranslationTexts = Readonly<Record<string, string>>;

/** One item of the panel's list: the Persian text plus which languages are filled. */
export interface TranslationListItem {
  readonly id: string;
  readonly label: string;
  readonly context: string | null;
  readonly base: TranslationTexts;
  /** True when the language has at least one field filled for this item. */
  readonly translated: Readonly<Record<OtherLanguage, boolean>>;
}

export interface TranslationListPage {
  readonly items: readonly TranslationListItem[];
  readonly nextCursor: string | null;
}

/** One entity with its Persian text and the three languages, as the form loads it. */
export interface TranslationView {
  readonly entityType: TranslationEntityType;
  readonly entityId: string;
  readonly label: string;
  readonly context: string | null;
  /** The fields this entity type may translate, in the panel's order. */
  readonly fields: readonly string[];
  readonly base: TranslationTexts;
  readonly translations: Readonly<Record<OtherLanguage, TranslationTexts>>;
  readonly updatedAt: string | null;
}

/** The three languages of a fresh entity, with nothing filled. */
function emptyLanguages(): Record<OtherLanguage, TranslationTexts> {
  return { en: {}, tr: {}, ar: {} };
}

/** Keeps only the allowed fields of one stored language, in the panel's order. */
function cleanTexts(
  entityType: TranslationEntityType,
  texts: TranslationTexts,
): Record<string, string> {
  const clean: Record<string, string> = {};

  for (const field of translationFields(entityType)) {
    const value = texts[field];

    if (value !== undefined && value !== '') clean[field] = value;
  }

  return clean;
}

/**
 * Prints the translated text of every field the row carries, and keeps the
 * Persian text wherever the reader's language has nothing yet.
 *
 * Only a field the entity type allows can be overlaid, and only onto a field the
 * row already has as text (or as an empty optional): a translation can never
 * invent a key, turn an object into a string or change a number.
 */
function overlay<T extends object>(
  entityType: TranslationEntityType,
  row: T,
  texts: TranslationTexts | undefined,
): T {
  if (texts === undefined) return row;

  const copy: Record<string, unknown> = { ...(row as Record<string, unknown>) };
  let changed = false;

  for (const field of translationFields(entityType)) {
    const value = texts[field];

    if (value === undefined || value === '') continue;
    if (!(field in copy)) continue;

    const current = copy[field];

    if (current !== null && typeof current !== 'string') continue;

    copy[field] = value;
    changed = true;
  }

  return (changed ? copy : row) as T;
}

@Injectable()
export class TranslationsService {
  constructor(
    @Inject(CONTENT_TRANSLATION_REPOSITORY)
    private readonly repository: ContentTranslationRepository,
    @Inject(TRANSLATION_SOURCE) private readonly source: TranslationSource,
  ) {}

  /** The panel's list of one entity type, with the translation state of each item. */
  async list(
    entityType: TranslationEntityType,
    query: { readonly q?: string; readonly limit: number; readonly cursor?: string },
  ): Promise<TranslationListPage> {
    const page = await this.source.list(entityType, query);
    const ids = page.items.map((item) => item.id);

    const rows = await Promise.all(
      OTHER_LANGUAGES.map((locale) => this.repository.listForEntities(entityType, ids, locale)),
    );

    const filled = new Map<string, Set<OtherLanguage>>();

    for (const [index, locale] of OTHER_LANGUAGES.entries()) {
      for (const row of rows[index] ?? []) {
        if (Object.keys(row.texts).length === 0) continue;

        const set = filled.get(row.entityId) ?? new Set<OtherLanguage>();
        set.add(locale);
        filled.set(row.entityId, set);
      }
    }

    return {
      items: page.items.map((item) => ({
        id: item.id,
        label: item.label,
        context: item.context,
        base: item.base,
        translated: {
          en: filled.get(item.id)?.has('en') ?? false,
          tr: filled.get(item.id)?.has('tr') ?? false,
          ar: filled.get(item.id)?.has('ar') ?? false,
        },
      })),
      nextCursor: page.nextCursor,
    };
  }

  /** One entity with all three languages; an unknown id is the generic 404. */
  async read(entityType: TranslationEntityType, entityId: string): Promise<TranslationView> {
    const item = await this.requireItem(entityType, entityId);
    const rows = await this.repository.findForEntity(entityType, entityId);

    return this.view(entityType, item, rows);
  }

  /** Replaces the whole translation set of one entity and answers the saved state. */
  async save(
    entityType: TranslationEntityType,
    entityId: string,
    input: TranslationWriteInput,
    actorId: string | null,
  ): Promise<TranslationView> {
    const item = await this.requireItem(entityType, entityId);

    await this.repository.replaceForEntity(
      entityType,
      entityId,
      this.rowsOf(entityType, input),
      actorId,
    );

    return this.read(entityType, entityId);
  }

  /** The athlete's own profile translation form: headline and belt. */
  async readOwnProfile(userId: string): Promise<TranslationView> {
    const item = await this.requireOwnProfile(userId);
    const rows = await this.repository.findForEntity('athlete_profile', item.id);

    return this.view('athlete_profile', item, rows);
  }

  /** Saves the athlete's own headline and belt in the other three languages. */
  async saveOwnProfile(userId: string, input: TranslationWriteInput): Promise<TranslationView> {
    const item = await this.requireOwnProfile(userId);

    await this.repository.replaceForEntity(
      'athlete_profile',
      item.id,
      this.rowsOf('athlete_profile', input),
      userId,
    );

    return this.readOwnProfile(userId);
  }

  /**
   * The texts a reader's language has for these entities, keyed by entity id.
   * Persian is the base language and never needs a lookup: the caller already
   * holds the Persian text.
   */
  async textsFor(
    entityType: TranslationEntityType,
    entityIds: readonly string[],
    locale: SiteLanguage,
  ): Promise<Map<string, TranslationTexts>> {
    const texts = new Map<string, TranslationTexts>();

    if (locale === 'fa' || entityIds.length === 0) return texts;

    const rows = await this.repository.listForEntities(entityType, entityIds, locale);

    for (const row of rows) texts.set(row.entityId, row.texts);

    return texts;
  }

  /** One row in the reader's language: translated fields over the Persian ones. */
  async localizeRow<T extends object>(
    entityType: TranslationEntityType,
    row: T,
    id: string | null,
    locale: SiteLanguage,
  ): Promise<T> {
    if (locale === 'fa' || id === null) return row;

    const texts = await this.textsFor(entityType, [id], locale);

    return overlay(entityType, row, texts.get(id));
  }

  /** Many rows in the reader's language, in one query. */
  async localizeRows<T extends object>(
    entityType: TranslationEntityType,
    rows: readonly T[],
    idOf: (row: T) => string | null,
    locale: SiteLanguage,
  ): Promise<T[]> {
    if (locale === 'fa' || rows.length === 0) return [...rows];

    const ids = [...new Set(rows.map(idOf).filter((id): id is string => id !== null))];
    const texts = await this.textsFor(entityType, ids, locale);

    return rows.map((row) => overlay(entityType, row, texts.get(idOf(row) ?? '')));
  }

  private async requireItem(
    entityType: TranslationEntityType,
    entityId: string,
  ): Promise<TranslationSourceItem> {
    const item = await this.source.find(entityType, entityId);

    if (item === null) throw new NotFoundException();

    return item;
  }

  private async requireOwnProfile(userId: string): Promise<TranslationSourceItem> {
    const item = await this.source.findProfileForUser(userId);

    if (item === null) throw new NotFoundException();

    return item;
  }

  private view(
    entityType: TranslationEntityType,
    item: TranslationSourceItem,
    rows: readonly ContentTranslationRow[],
  ): TranslationView {
    const translations = emptyLanguages();
    let updatedAt: Date | null = null;

    for (const row of rows) {
      translations[row.locale] = cleanTexts(entityType, row.texts);

      if (updatedAt === null || row.updatedAt > updatedAt) updatedAt = row.updatedAt;
    }

    return {
      entityType,
      entityId: item.id,
      label: item.label,
      context: item.context,
      fields: translationFields(entityType),
      base: item.base,
      translations,
      updatedAt: updatedAt === null ? null : updatedAt.toISOString(),
    };
  }

  /** The rows to write: only the languages sent, and only the languages with text. */
  private rowsOf(
    entityType: TranslationEntityType,
    input: TranslationWriteInput,
  ): { locale: OtherLanguage; texts: Record<string, string> }[] {
    const rows: { locale: OtherLanguage; texts: Record<string, string> }[] = [];

    for (const locale of OTHER_LANGUAGES) {
      const texts = cleanTexts(entityType, input.languages[locale] ?? {});

      if (Object.keys(texts).length > 0) rows.push({ locale, texts });
    }

    return rows;
  }
}
