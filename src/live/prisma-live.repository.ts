import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import type {
  LiveStreamRepository,
  LiveStreamState,
  LiveStreamUpdate,
} from './live.repository';

/** The only id the singleton row may have; `CHECK (id = 1)` backs this up. */
export const LIVE_STREAM_ID = 1;

const STATE_FIELDS = { enabled: true, videoId: true, updatedAt: true } as const;

/**
 * The Prisma-backed broadcast switch.
 *
 * One row, three columns. `update` is a single UPDATE on that row and there is
 * no code path that creates one: the migration owns the row, and `live_stream`
 * grants `kfa_app` only SELECT and UPDATE.
 */
@Injectable()
export class PrismaLiveStreamRepository implements LiveStreamRepository {
  constructor(private readonly prisma: PrismaService) {}

  async read(tx?: Prisma.TransactionClient): Promise<LiveStreamState | null> {
    const client = tx ?? this.prisma;
    const row = await client.liveStream.findUnique({
      where: { id: LIVE_STREAM_ID },
      select: STATE_FIELDS,
    });

    return row === null
      ? null
      : { enabled: row.enabled, videoId: row.videoId, updatedAt: row.updatedAt };
  }

  async update(
    input: LiveStreamUpdate,
    tx?: Prisma.TransactionClient,
  ): Promise<LiveStreamState> {
    const client = tx ?? this.prisma;
    const row = await client.liveStream.update({
      where: { id: LIVE_STREAM_ID },
      data: { enabled: input.enabled, videoId: input.videoId },
      select: STATE_FIELDS,
    });

    return { enabled: row.enabled, videoId: row.videoId, updatedAt: row.updatedAt };
  }
}
