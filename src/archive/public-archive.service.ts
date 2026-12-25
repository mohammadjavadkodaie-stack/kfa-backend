import { Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import type { SiteLanguage } from '../translations/translations.constants';
import { TranslationsService } from '../translations/translations.service';
import { YoutubeService, type PublicYoutubeChannel } from '../youtube/youtube.service';
import { isArchiveId, type PublicArchiveQuery } from './archive.dto';
import {
  ARCHIVE_REPOSITORY,
  type ArchiveVideoRepository,
  type ArchiveVideoRow,
} from './archive.repository';

/**
 * The public face of the archive (stage 27): the list and one video, with only
 * the columns a visitor may see. The staff attribution columns are dropped
 * field by field, so a column added to the table later cannot leak here.
 *
 * Since stage 29 the list also says where the YouTube channel behind the
 * archive lives, so the page can offer a link to it; the channel is optional
 * here, and a read that cannot answer one simply omits it.
 */

export interface PublicArchiveItem {
  readonly id: string;
  readonly title: string;
  readonly description: string | null;
  /** The eleven character YouTube id; the page builds the frame address itself. */
  readonly videoId: string;
  /** The day of the bout as `YYYY-MM-DD`. */
  readonly eventDate: string;
}

export interface PublicArchivePage {
  readonly items: PublicArchiveItem[];
  /** `null` on the last page; otherwise the id the next page starts after. */
  readonly nextCursor: string | null;
  /** Where the channel lives, when one is connected; `null` otherwise. */
  readonly channel: PublicYoutubeChannel | null;
}

function toItem(row: ArchiveVideoRow): PublicArchiveItem {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    videoId: row.videoId,
    eventDate: row.eventDate.toISOString().slice(0, 10),
  };
}

@Injectable()
export class PublicArchiveService {
  constructor(
    @Inject(ARCHIVE_REPOSITORY) private readonly repository: ArchiveVideoRepository,
    @Optional() private readonly youtube?: YoutubeService,
    /** Optional so a deployment without the translations module still reads. */
    @Optional() private readonly translations?: TranslationsService,
  ) {}

  async list(query: PublicArchiveQuery): Promise<PublicArchivePage> {
    const [rows, channel] = await Promise.all([
      this.repository.list(query.limit + 1, query.cursor),
      this.channel(),
    ]);

    if (rows.length <= query.limit) {
      return {
        items: await this.localize(rows.map(toItem), query.locale),
        nextCursor: null,
        channel,
      };
    }

    const items = rows.slice(0, query.limit);
    const last = items.at(-1);

    return {
      items: await this.localize(items.map(toItem), query.locale),
      nextCursor: last === undefined ? null : last.id,
      channel,
    };
  }

  /** A malformed id is answered with the same generic 404 as a missing row. */
  async read(archiveId: string, locale: SiteLanguage = 'fa'): Promise<PublicArchiveItem> {
    if (!isArchiveId(archiveId)) throw new NotFoundException();

    const row = await this.repository.findById(archiveId);

    if (row === null) throw new NotFoundException();

    const [item] = await this.localize([toItem(row)], locale);

    return item ?? toItem(row);
  }

  /** Stage 33: the title and description in the reader's language. */
  private async localize(
    items: readonly PublicArchiveItem[],
    locale: SiteLanguage,
  ): Promise<PublicArchiveItem[]> {
    if (this.translations === undefined || locale === 'fa') return [...items];

    return this.translations.localizeRows('archive_video', items, (item) => item.id, locale);
  }

  /** The channel link; a read that fails omits the link, never the list. */
  private async channel(): Promise<PublicYoutubeChannel | null> {
    if (this.youtube === undefined) return null;

    try {
      return await this.youtube.publicChannel();
    } catch {
      return null;
    }
  }
}
