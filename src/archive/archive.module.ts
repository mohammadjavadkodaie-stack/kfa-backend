import { MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { noStoreMiddleware } from '../common/middleware/no-store.middleware';
import { RateLimitModule } from '../rate-limit/rate-limit.module';
import { TranslationsModule } from '../translations/translations.module';
import { YoutubeModule } from '../youtube/youtube.module';
import { AdminArchiveController } from './admin-archive.controller';
import { ArchiveStoreModule } from './archive-store.module';
import { ArchiveService } from './archive.service';
import { PublicArchiveController } from './public-archive.controller';
import { PublicArchiveService } from './public-archive.service';

/**
 * The archive of past broadcasts (stage 27): the public list and player page,
 * and the panel that files each video. Since stage 29 the public page also
 * knows the YouTube channel behind it and refreshes itself from the channel's
 * feed, which is why the module reads `YoutubeModule`.
 */
@Module({
  // AuthModule supplies the shared guards, AuditModule the trail every write
  // joins in its own transaction, RateLimitModule the per-address budget of the
  // two public reads, ArchiveStoreModule the table itself and YoutubeModule the
  // channel. The table lives in its own module because the channel imports it
  // the other way round.
  imports: [
    AuthModule,
    AuditModule,
    RateLimitModule,
    ArchiveStoreModule,
    YoutubeModule,
    TranslationsModule,
  ],
  controllers: [AdminArchiveController, PublicArchiveController],
  providers: [ArchiveService, PublicArchiveService],
})
export class ArchiveModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // The panel's list must never be replayed from a cache.
    consumer.apply(noStoreMiddleware).forRoutes(AdminArchiveController);
  }
}
