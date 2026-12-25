import type { Prisma } from '@prisma/client';

/**
 * The storage seam behind the one YouTube channel (stage 29).
 *
 * There is exactly one row (`id = 1`) and the migration inserts it, so this
 * interface can only read it and update it. It has no insert and no delete: the
 * runtime role holds no such privilege, and a missing row is a deployment that
 * has not run the migration, not a state the application may invent.
 */

/** DI token so the Prisma implementation can be swapped in tests. */
export const YOUTUBE_CHANNEL_REPOSITORY = Symbol('YOUTUBE_CHANNEL_REPOSITORY');

/** The only id the singleton row may have; `CHECK (id = 1)` backs this up. */
export const YOUTUBE_CHANNEL_ID = 1;

/** What the row holds: the handle, the resolved id and the sync stamp. */
export interface YoutubeChannelState {
  readonly handle: string | null;
  readonly channelId: string | null;
  readonly updatedById: string | null;
  readonly lastSyncedAt: Date | null;
  readonly updatedAt: Date | null;
}

/** The connection the panel saves: both fields move together. */
export interface YoutubeChannelSave {
  readonly handle: string | null;
  readonly channelId: string;
  readonly updatedById: string;
}

export interface YoutubeChannelRepository {
  /** The single row, or `null` when the migration has not run yet. */
  read(tx?: Prisma.TransactionClient): Promise<YoutubeChannelState | null>;

  /** One UPDATE of the connection; the sync stamp is left where it is. */
  save(input: YoutubeChannelSave, tx: Prisma.TransactionClient): Promise<YoutubeChannelState>;

  /** One UPDATE of the sync stamp only. */
  markSynced(at: Date, tx?: Prisma.TransactionClient): Promise<void>;
}
