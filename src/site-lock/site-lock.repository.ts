/**
 * The storage seam behind the global site lock (Stage 12.4b).
 *
 * There is exactly one row (`id = 1`) and the migration inserts it, so this
 * interface can only read the current state and flip `locked`. It deliberately
 * has no insert, delete or create: the runtime role has no such privilege, and a
 * missing row is a deployment that has not run the migration, not a state the
 * application may invent.
 */

/** DI token so the Prisma implementation can be swapped in tests. */
export const SITE_LOCK_REPOSITORY = Symbol('SITE_LOCK_REPOSITORY');

/** The switch and when it was last set. Nothing else is stored. */
export interface SiteLockState {
  readonly locked: boolean;
  readonly lockedAt: Date | null;
}

export interface SiteLockRepository {
  /** The single row, or `null` when the migration has not run yet. */
  read(): Promise<SiteLockState | null>;

  /**
   * Flips the switch on the single row and returns the state as stored - one
   * UPDATE, never a read-then-write, and never an insert.
   */
  setLocked(locked: boolean): Promise<SiteLockState>;
}
