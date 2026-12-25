import { MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { ArchiveStoreModule } from '../archive/archive-store.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { noStoreMiddleware } from '../common/middleware/no-store.middleware';
import { AdminYoutubeController } from './admin-youtube.controller';
import { YOUTUBE_CHANNEL_REPOSITORY } from './youtube-channel.repository';
import { YOUTUBE_CLIENT, HttpYoutubeClient } from './youtube.client';
import { PrismaYoutubeChannelRepository } from './prisma-youtube-channel.repository';
import { YoutubeService } from './youtube.service';

/**
 * The official YouTube channel (stage 29): the connection the panel saves, the
 * live check the broadcast page reads and the feed sync that fills the archive.
 *
 * The archive store arrives on its own module (`ArchiveStoreModule`) rather than
 * through `ArchiveModule`, because the archive module reads the channel back
 * for its public page and two modules importing each other would be a cycle.
 */
@Module({
  imports: [AuthModule, AuditModule, ArchiveStoreModule],
  controllers: [AdminYoutubeController],
  providers: [
    YoutubeService,
    { provide: YOUTUBE_CLIENT, useClass: HttpYoutubeClient },
    { provide: YOUTUBE_CHANNEL_REPOSITORY, useClass: PrismaYoutubeChannelRepository },
  ],
  exports: [YoutubeService],
})
export class YoutubeModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // The panel's answer describes a connection the public does not see whole.
    consumer.apply(noStoreMiddleware).forRoutes(AdminYoutubeController);
  }
}
