import { Inject, Injectable, Optional } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import {
  SITE_LOCK_REPOSITORY,
  type SiteLockRepository,
  type SiteLockState,
} from './site-lock.repository';

/** How long an answer from the store is trusted, in milliseconds. */
export const SITE_LOCK_CACHE_TTL_MS = 2_000;

/** Injectable millisecond clock, so a spec can prove the 2s window without waiting. */
export type SiteLockClock = () => number;

/** DI token for the clock; the default is `Date.now`. */
export const SITE_LOCK_CLOCK = Symbol('SITE_LOCK_CLOCK');

const UNLOCKED: SiteLockState = { locked: false, lockedAt: null };

/**
 * The single process-wide view of the site lock.
 *
 * Every request asks this, so the store is read at most once per 2 seconds and
 * the answer is cached. The cache exists only to keep the hot path cheap: it
 * never decides on its own - each request re-checks `isLocked`, and a write
 * through `setLocked` refreshes the cache immediately.
 *
 * A read failure never flips the switch. The last known value is kept (the
 * process starts unlocked) and one redacted warning is logged with no detail at
 * all - the failure is not the caller's business, and the message must not carry
 * a driver error, a host or a query.
 */
@Injectable()
export class SiteLockService {
  /** Last known answer; every request reads it, only a refresh writes it. */
  private cached: SiteLockState = UNLOCKED;
  private readAt = Number.NEGATIVE_INFINITY;
  private readonly now: SiteLockClock;

  constructor(
    @Inject(SITE_LOCK_REPOSITORY) private readonly repository: SiteLockRepository,
    @Optional() @Inject(SITE_LOCK_CLOCK) clock?: SiteLockClock,
    @Optional() private readonly logger?: PinoLogger,
  ) {
    this.now = clock ?? Date.now;
  }

  /**
   * Whether the site is locked. Served from the cache inside the 2 second
   * window; a caller waiting on the store is the only cost of a cold read.
   */
  async isLocked(): Promise<boolean> {
    await this.refresh();
    return this.cached.locked;
  }

  /** The whole row, for the emergency read that has to report `lockedAt` too. */
  async state(): Promise<SiteLockState> {
    await this.refresh();
    return this.cached;
  }

  /**
   * Writes the switch and refreshes the cache at once, so the very next request
   * in this process already sees the new value. Setting the value the row
   * already has is a no-op that still returns the current state (idempotent).
   *
   * A write failure is not swallowed: the caller is the emergency surface, and
   * it must know the switch did not move.
   */
  async setLocked(locked: boolean): Promise<SiteLockState> {
    this.cached = await this.repository.setLocked(locked);
    this.readAt = this.now();
    return this.cached;
  }

  private async refresh(): Promise<void> {
    const now = this.now();
    if (now - this.readAt < SITE_LOCK_CACHE_TTL_MS) return;

    // Stamp the attempt even when it fails: a store outage must not turn into
    // one query and one warning per request.
    this.readAt = now;

    try {
      // A missing row is a deployment that has not run the migration yet: the
      // site stays open rather than refusing every request.
      this.cached = (await this.repository.read()) ?? UNLOCKED;
    } catch {
      // Keep the last known value and say nothing beyond the fact of the
      // failure. While locked this fails closed, because the last known value
      // is the one the operator set.
      this.logger?.warn({}, 'site_lock_read_failed');
    }
  }
}
