import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  YOUTUBE_CHANNEL_ID,
  type YoutubeChannelRepository,
  type YoutubeChannelSave,
  type YoutubeChannelState,
} from './youtube-channel.repository';

const STATE_FIELDS = {
  handle: true,
  channelId: true,
  updatedById: true,
  lastSyncedAt: true,
  updatedAt: true,
} as const;

/**
 * The Prisma-backed channel row.
 *
 * One row, six columns. `save` and `markSynced` are single UPDATEs on that row
 * and there is no code path that creates one: the migration owns the row, and
 * `youtube_channel` grants `kfa_app` only SELECT and column-level UPDATE.
 */
@Injectable()
export class PrismaYoutubeChannelRepository implements YoutubeChannelRepository {
  constructor(private readonly prisma: PrismaService) {}

  async read(tx?: Prisma.TransactionClient): Promise<YoutubeChannelState | null> {
    const client = tx ?? this.prisma;
    const row = await client.youtubeChannel.findUnique({
      where: { id: YOUTUBE_CHANNEL_ID },
      select: STATE_FIELDS,
    });

    return row === null ? null : { ...row };
  }

  async save(
    input: YoutubeChannelSave,
    tx: Prisma.TransactionClient,
  ): Promise<YoutubeChannelState> {
    const row = await tx.youtubeChannel.update({
      where: { id: YOUTUBE_CHANNEL_ID },
      data: {
        handle: input.handle,
        channelId: input.channelId,
        updatedById: input.updatedById,
      },
      select: STATE_FIELDS,
    });

    return { ...row };
  }

  async markSynced(at: Date, tx?: Prisma.TransactionClient): Promise<void> {
    const client = tx ?? this.prisma;

    await client.youtubeChannel.update({
      where: { id: YOUTUBE_CHANNEL_ID },
      data: { lastSyncedAt: at },
      select: { id: true },
    });
  }
}
