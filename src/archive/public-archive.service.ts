import { Inject, Injectable, NotFoundException } from '@nestjs/common';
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
  constructor(@Inject(ARCHIVE_REPOSITORY) private readonly repository: ArchiveVideoRepository) {}

  async list(query: PublicArchiveQuery): Promise<PublicArchivePage> {
    const rows = await this.repository.list(query.limit + 1, query.cursor);

    if (rows.length <= query.limit) {
      return { items: rows.map(toItem), nextCursor: null };
    }

    const items = rows.slice(0, query.limit);
    const last = items.at(-1);

    return { items: items.map(toItem), nextCursor: last === undefined ? null : last.id };
  }

  /** A malformed id is answered with the same generic 404 as a missing row. */
  async read(archiveId: string): Promise<PublicArchiveItem> {
    if (!isArchiveId(archiveId)) throw new NotFoundException();

    const row = await this.repository.findById(archiveId);

    if (row === null) throw new NotFoundException();

    return toItem(row);
  }
}
