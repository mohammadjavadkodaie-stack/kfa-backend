import { Module } from '@nestjs/common';
import { ARCHIVE_REPOSITORY } from './archive.repository';
import { PrismaArchiveVideoRepository } from './prisma-archive.repository';

/**
 * The `archive_videos` table on its own (stage 29).
 *
 * Split from `ArchiveModule` so the YouTube channel can file the channel's
 * uploads without importing the archive module - the archive module reads the
 * channel back, and two modules importing each other would be a cycle. One
 * provider, one token: the table keeps a single repository everywhere.
 */
@Module({
  providers: [{ provide: ARCHIVE_REPOSITORY, useClass: PrismaArchiveVideoRepository }],
  exports: [ARCHIVE_REPOSITORY],
})
export class ArchiveStoreModule {}
