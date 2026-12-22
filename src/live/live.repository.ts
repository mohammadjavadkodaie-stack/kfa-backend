import type { Prisma } from '@prisma/client';

/**
 * The storage seam behind the one live broadcast (Stage 19).
 *
 * There is exactly one row (`id = 1`) and the migration inserts it, so this
 * interface can only read it and update it. It has no insert and no delete: the
 * runtime role holds no such privilege, and a missing row is a deployment that
 * has not run the migration, not a state the application may invent.
 */

/** DI token so the Prisma implementation can be swapped in tests. */
export const LIVE_STREAM_REPOSITORY = Symbol('LIVE_STREAM_REPOSITORY');

/** What the row holds: the switch, the broadcast id and when it last moved. */
export interface LiveStreamState {
  readonly enabled: boolean;
  readonly videoId: string | null;
  readonly updatedAt: Date | null;
}

export interface LiveStreamUpdate {
  readonly enabled: boolean;
  readonly videoId: string | null;
}

export interface LiveStreamRepository {
  /** The single row, or `null` when the migration has not run yet. */
  read(tx?: Prisma.TransactionClient): Promise<LiveStreamState | null>;

  /** One UPDATE on the single row; never a read-then-write, never an insert. */
  update(input: LiveStreamUpdate, tx?: Prisma.TransactionClient): Promise<LiveStreamState>;
}
