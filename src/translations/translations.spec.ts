import { BadRequestException, NotFoundException } from '@nestjs/common';

import {
  parseEntityId,
  parsePublicLocaleQuery,
  parseTranslationEntityType,
  parseTranslationListQuery,
  parseTranslationWrite,
} from './translations.dto';
import type {
  ContentTranslationRepository,
  ContentTranslationRow,
} from './translations.repository';
import { TranslationsService } from './translations.service';
import type {
  TranslationSource,
  TranslationSourceItem,
  TranslationSourcePage,
} from './translation-sources';

const PROFILE_ID = '11111111-1111-4111-8111-111111111111';
const HIGHLIGHT_ID = '22222222-2222-4222-8222-222222222222';
const NOW = new Date('2026-12-31T10:00:00.000Z');

const PROFILE: TranslationSourceItem = {
  id: PROFILE_ID,
  label: 'فرشته حسن زاده',
  context: null,
  base: { bio: 'اولین مدال طلای جهانی', belt: 'خان ۹ موی تای' },
};

const HIGHLIGHT: TranslationSourceItem = {
  id: HIGHLIGHT_ID,
  label: 'پرچمدار کاروان تیم ملی',
  context: 'فرشته حسن زاده',
  base: { text: 'پرچمدار کاروان تیم ملی' },
};

/** An in-memory store that behaves like the table: one row per language. */
class FakeTranslations implements ContentTranslationRepository {
  readonly rows: ContentTranslationRow[] = [];

  seed(
    entityType: string,
    entityId: string,
    locale: 'en' | 'tr' | 'ar',
    texts: Record<string, string>,
  ) {
    this.rows.push({ entityType, entityId, locale, texts, updatedById: null, updatedAt: NOW });
  }

  async findForEntity(entityType: string, entityId: string): Promise<ContentTranslationRow[]> {
    return this.rows.filter((row) => row.entityType === entityType && row.entityId === entityId);
  }

  async listForEntities(
    entityType: string,
    entityIds: readonly string[],
    locale: 'en' | 'tr' | 'ar',
  ): Promise<ContentTranslationRow[]> {
    return this.rows.filter(
      (row) =>
        row.entityType === entityType && row.locale === locale && entityIds.includes(row.entityId),
    );
  }

  async replaceForEntity(
    entityType: string,
    entityId: string,
    rows: readonly {
      readonly locale: 'en' | 'tr' | 'ar';
      readonly texts: Record<string, string>;
    }[],
    updatedById: string | null,
  ): Promise<void> {
    for (let index = this.rows.length - 1; index >= 0; index -= 1) {
      const row = this.rows[index];

      if (row?.entityType === entityType && row.entityId === entityId) this.rows.splice(index, 1);
    }

    for (const row of rows) {
      this.rows.push({
        entityType,
        entityId,
        locale: row.locale,
        texts: row.texts,
        updatedById,
        updatedAt: NOW,
      });
    }
  }
}

class FakeSource implements TranslationSource {
  readonly items: TranslationSourceItem[] = [PROFILE, HIGHLIGHT];
  readonly ownProfiles = new Map<string, TranslationSourceItem>();

  constructor() {
    this.ownProfiles.set('user-1', PROFILE);
  }

  async list(
    entityType: string,
    query: { readonly q?: string; readonly limit: number; readonly cursor?: string },
  ): Promise<TranslationSourcePage> {
    const matching = this.items.filter(
      (item) =>
        (entityType === 'athlete_profile' ? item === PROFILE : item === HIGHLIGHT) &&
        (query.q === undefined || item.label.includes(query.q)),
    );

    return { items: matching.slice(0, query.limit), nextCursor: null };
  }

  async find(entityType: string, entityId: string): Promise<TranslationSourceItem | null> {
    if (entityType === 'athlete_profile' && entityId === PROFILE_ID) return PROFILE;
    if (entityType === 'athlete_highlight' && entityId === HIGHLIGHT_ID) return HIGHLIGHT;

    return null;
  }

  async findProfileForUser(userId: string): Promise<TranslationSourceItem | null> {
    return this.ownProfiles.get(userId) ?? null;
  }
}

function createService(): { service: TranslationsService; repository: FakeTranslations } {
  const repository = new FakeTranslations();

  return { service: new TranslationsService(repository, new FakeSource()), repository };
}

describe('translation DTOs', () => {
  it('accepts only the entity types the site knows', () => {
    expect(parseTranslationEntityType('athlete_profile')).toBe('athlete_profile');
    expect(() => parseTranslationEntityType('news_item')).toThrow(NotFoundException);
    expect(() => parseTranslationEntityType(undefined)).toThrow(NotFoundException);
  });

  it('accepts a uuid, a slug or a slot as an entity id', () => {
    expect(parseEntityId(PROFILE_ID)).toBe(PROFILE_ID);
    expect(parseEntityId('kfa-federation')).toBe('kfa-federation');
    expect(parseEntityId('slot-1')).toBe('slot-1');
    expect(() => parseEntityId('')).toThrow(NotFoundException);
    expect(() => parseEntityId('a/b')).toThrow(NotFoundException);
  });

  it('reads a full write, trimming text and dropping cleared fields', () => {
    const parsed = parseTranslationWrite('athlete_profile', {
      translations: {
        en: { bio: '  First world gold  ', belt: '   ' },
        tr: { bio: 'İlk dünya altını' },
        ar: {},
      },
    });

    expect(parsed.languages).toEqual({
      en: { bio: 'First world gold' },
      tr: { bio: 'İlk dünya altını' },
      ar: {},
    });
  });

  it('refuses an unknown field, an unknown language and a non-object body', () => {
    expect(() =>
      parseTranslationWrite('athlete_profile', { translations: { en: { city: 'Tehran' } } }),
    ).toThrow(BadRequestException);
    expect(() =>
      parseTranslationWrite('athlete_profile', { translations: { de: { bio: 'x' } } }),
    ).toThrow(BadRequestException);
    expect(() => parseTranslationWrite('athlete_profile', {})).toThrow(BadRequestException);
    expect(() =>
      parseTranslationWrite('athlete_profile', { translations: { en: { bio: 'a' } }, extra: 1 }),
    ).toThrow(BadRequestException);
  });

  it('refuses a text longer than the field cap and one with control characters', () => {
    expect(() =>
      parseTranslationWrite('athlete_profile', {
        translations: { en: { bio: 'a'.repeat(161) } },
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      parseTranslationWrite('athlete_profile', {
        translations: { en: { bio: 'line\nbreak' } },
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      parseTranslationWrite('athlete_profile', { translations: { en: { bio: '<b>bold</b>' } } }),
    ).toThrow(BadRequestException);
  });

  it('defaults the public locale to Persian and refuses an unknown one', () => {
    expect(parsePublicLocaleQuery({})).toEqual({ locale: 'fa' });
    expect(parsePublicLocaleQuery({ locale: 'en' })).toEqual({ locale: 'en' });
    expect(() => parsePublicLocaleQuery({ locale: 'de' })).toThrow(BadRequestException);
    expect(() => parsePublicLocaleQuery({ locale: 'en', page: '2' })).toThrow(BadRequestException);
  });

  it('bounds the admin list query', () => {
    expect(parseTranslationListQuery({})).toEqual({ limit: 20 });
    expect(parseTranslationListQuery({ q: '  فرشته ', limit: '5' })).toEqual({
      q: 'فرشته',
      limit: 5,
    });
    expect(() => parseTranslationListQuery({ limit: '51' })).toThrow(BadRequestException);
  });
});

describe('TranslationsService', () => {
  it('lists the items with the languages that have at least one field', async () => {
    const { service, repository } = createService();
    repository.seed('athlete_profile', PROFILE_ID, 'en', { bio: 'First world gold' });

    const page = await service.list('athlete_profile', { limit: 20 });

    expect(page.items).toEqual([
      {
        id: PROFILE_ID,
        label: 'فرشته حسن زاده',
        context: null,
        base: PROFILE.base,
        translated: { en: true, tr: false, ar: false },
      },
    ]);
    expect(page.nextCursor).toBeNull();
  });

  it('reads one entity with the three languages and the allowed fields', async () => {
    const { service, repository } = createService();
    repository.seed('athlete_profile', PROFILE_ID, 'en', { bio: 'First world gold', city: 'x' });

    const view = await service.read('athlete_profile', PROFILE_ID);

    expect(view.fields).toEqual(['bio', 'belt']);
    expect(view.base).toEqual(PROFILE.base);
    // A field the entity type does not allow never reaches the panel either.
    expect(view.translations).toEqual({
      en: { bio: 'First world gold' },
      tr: {},
      ar: {},
    });
    expect(view.updatedAt).toBe(NOW.toISOString());
  });

  it('answers the generic 404 for an entity that does not exist', async () => {
    const { service } = createService();

    await expect(service.read('athlete_profile', 'missing')).rejects.toThrow(NotFoundException);
    await expect(
      service.save('athlete_profile', 'missing', { languages: { en: { bio: 'x' } } }, 'user-1'),
    ).rejects.toThrow(NotFoundException);
  });

  it('replaces the whole translation set and returns the saved state', async () => {
    const { service, repository } = createService();
    repository.seed('athlete_profile', PROFILE_ID, 'ar', { bio: 'قديم' });

    const view = await service.save(
      'athlete_profile',
      PROFILE_ID,
      { languages: { en: { bio: 'First world gold', belt: '' }, tr: {}, ar: {} } },
      'admin-1',
    );

    expect(view.translations).toEqual({
      en: { bio: 'First world gold' },
      tr: {},
      ar: {},
    });
    expect(repository.rows).toHaveLength(1);
    expect(repository.rows[0]?.updatedById).toBe('admin-1');
  });

  it('saves the athlete own profile and refuses an account without one', async () => {
    const { service } = createService();

    const view = await service.saveOwnProfile('user-1', { languages: { en: { belt: 'Khan 9' } } });

    expect(view.entityId).toBe(PROFILE_ID);
    expect(view.translations.en).toEqual({ belt: 'Khan 9' });
    await expect(service.readOwnProfile('user-2')).rejects.toThrow(NotFoundException);
  });

  it('prints the reader language over the Persian text and keeps the rest', async () => {
    const { service, repository } = createService();
    repository.seed('athlete_profile', PROFILE_ID, 'en', { bio: 'First world gold' });

    const row = { id: PROFILE_ID, bio: 'اولین', belt: 'خان ۹', wins: 3 };
    const english = await service.localizeRow('athlete_profile', row, PROFILE_ID, 'en');

    expect(english).toEqual({ ...row, bio: 'First world gold' });
    // Nothing is translated for Persian or Turkish: the base text stays.
    expect(await service.localizeRow('athlete_profile', row, PROFILE_ID, 'fa')).toBe(row);
    expect(await service.localizeRow('athlete_profile', row, PROFILE_ID, 'tr')).toBe(row);
  });

  it('localizes a list in one query and ignores ids without a translation', async () => {
    const { service, repository } = createService();
    repository.seed('athlete_highlight', HIGHLIGHT_ID, 'tr', { text: 'Milli takım bayraktarı' });

    const rows = [
      { id: HIGHLIGHT_ID, text: 'پرچمدار' },
      { id: 'other', text: 'خط دیگر' },
    ];
    const turkish = await service.localizeRows('athlete_highlight', rows, (row) => row.id, 'tr');

    expect(turkish).toEqual([
      { id: HIGHLIGHT_ID, text: 'Milli takım bayraktarı' },
      { id: 'other', text: 'خط دیگر' },
    ]);
  });

  it('never overlays a field the row does not carry as text', async () => {
    const { service, repository } = createService();
    repository.seed('athlete_profile', PROFILE_ID, 'en', { bio: 'First world gold', wins: '9' });

    const row = { id: PROFILE_ID, bio: null, belt: null, wins: 3 };
    const english = await service.localizeRow('athlete_profile', row, PROFILE_ID, 'en');

    expect(english).toEqual({ ...row, bio: 'First world gold' });
  });
});
