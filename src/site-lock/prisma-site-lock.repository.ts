import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import type { SiteLockRepository, SiteLockState } from './site-lock.repository';

/** The only id the singleton row may have; `CHECK (id = 1)` backs this up. */
export const SITE_STATE_ID = 1;

const STATE_FIELDS = { locked: true, lockedAt: true } as const;

/**
 * The Prisma-backed site lock.
 *
 * One row, one column of interest. `setLocked` is a single UPDATE on that row
 * (nothing else in the table may change) and there is no code path that creates
 * a row: the migration owns the row, and `site_state` grants `kfa_app` only
 * SELECT and UPDATE.
 */
@Injectable()
export class PrismaSiteLockRepository implements SiteLockRepository {
  constructor(private readonly prisma: PrismaService) {}

  async read(): Promise<SiteLockState | null> {
    const row = await this.prisma.siteState.findUnique({
      where: { id: SITE_STATE_ID },
      select: STATE_FIELDS,
    });

    return row === null ? null : { locked: row.locked, lockedAt: row.lockedAt };
  }

  async setLocked(locked: boolean): Promise<SiteLockState> {
    const row = await this.prisma.siteState.update({
      where: { id: SITE_STATE_ID },
      // The stamp moves with the switch, so `lockedAt` always describes the
      // state the row is in right now.
      data: { locked, lockedAt: new Date() },
      select: STATE_FIELDS,
    });

    return { locked: row.locked, lockedAt: row.lockedAt };
  }
}
