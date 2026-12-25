import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { isNewsId, type NewsLanguage, type PublicNewsQuery } from './news.dto';
import {
  NEWS_REPOSITORY,
  type NewsImageRow,
  type NewsItemRow,
  type NewsRepository,
} from './news.repository';

/**
 * The public face of the news page (stage 28, body optional since stage 34).
 *
 * Every item carries the text of the reader's language; a field that language
 * does not have yet falls back to Persian, field by field, so a half-translated
 * item never shows an empty title or body. A poster-only item has no body in
 * any language, and its `body` is `null` rather than an empty string. Only the
 * resolved text leaves the API: the other languages and the staff attribution
 * columns stay behind.
 */

export interface PublicNewsItem {
  readonly id: string;
  readonly title: string;
  readonly summary: string | null;
  /** `null` for a poster-only item; never an empty string. */
  readonly body: string | null;
  /** The publishing day as `YYYY-MM-DD`. */
  readonly publishedAt: string;
  /** Path on this API (with a version query), or `null` without a picture. */
  readonly imageUrl: string | null;
}

export interface PublicNewsPage {
  readonly items: PublicNewsItem[];
  /** `null` on the last page; otherwise the id the next page starts after. */
  readonly nextCursor: string | null;
}

/** Where the picture of an item is served from; the site prefixes its API base. */
export const NEWS_IMAGE_PATH_PREFIX = '/public/news';

function suffixOf(language: NewsLanguage): string {
  return language.charAt(0).toUpperCase() + language.slice(1);
}

/** The text of one field in the reader's language, or the Persian one. */
function pick(row: NewsItemRow, field: 'title' | 'summary' | 'body', language: NewsLanguage) {
  const localized = language === 'fa' ? null : rowField(row, `${field}${suffixOf(language)}`);
  return localized ?? rowField(row, `${field}Fa`);
}

function rowField(row: NewsItemRow, key: string): string | null {
  const value = (row as unknown as Record<string, unknown>)[key];

  return typeof value === 'string' ? value : null;
}

function toItem(row: NewsItemRow, language: NewsLanguage): PublicNewsItem {
  const version =
    row.imageUpdatedAt === null ? null : Math.floor(row.imageUpdatedAt.getTime() / 1_000);

  return {
    id: row.id,
    title: pick(row, 'title', language) ?? row.titleFa,
    summary: pick(row, 'summary', language),
    body: pick(row, 'body', language),
    publishedAt: row.publishedAt.toISOString().slice(0, 10),
    imageUrl: version === null ? null : `${NEWS_IMAGE_PATH_PREFIX}/${row.id}/image?v=${version}`,
  };
}

@Injectable()
export class PublicNewsService {
  constructor(@Inject(NEWS_REPOSITORY) private readonly repository: NewsRepository) {}

  async list(query: PublicNewsQuery): Promise<PublicNewsPage> {
    const rows = await this.repository.list(query.limit + 1, query.cursor);

    if (rows.length <= query.limit) {
      return { items: rows.map((row) => toItem(row, query.locale)), nextCursor: null };
    }

    const page = rows.slice(0, query.limit);
    const last = page.at(-1);

    return {
      items: page.map((row) => toItem(row, query.locale)),
      nextCursor: last === undefined ? null : last.id,
    };
  }

  /** A malformed id is answered with the same generic 404 as a missing item. */
  async read(newsId: string, language: NewsLanguage): Promise<PublicNewsItem> {
    if (!isNewsId(newsId)) throw new NotFoundException();

    const row = await this.repository.findById(newsId);

    if (row === null) throw new NotFoundException();

    return toItem(row, language);
  }

  /** The picture of one item; `null` when it has none. */
  image(newsId: string): Promise<NewsImageRow | null> {
    if (!isNewsId(newsId)) return Promise.resolve(null);

    return this.repository.findImageById(newsId);
  }
}
