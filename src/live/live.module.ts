import { MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { noStoreMiddleware } from '../common/middleware/no-store.middleware';
import { RateLimitModule } from '../rate-limit/rate-limit.module';
import { YoutubeModule } from '../youtube/youtube.module';
import { AdminLiveController } from './admin-live.controller';
import { LIVE_STREAM_REPOSITORY } from './live.repository';
import { LiveService } from './live.service';
import { PrismaLiveStreamRepository } from './prisma-live.repository';
import { PublicLiveController } from './public-live.controller';

/**
 * The one live broadcast (Stage 19): the public state the page reads and the
 * switch the admin panel writes. Since stage 29 the public state also carries
 * the connected YouTube channel, which is why the module reads `YoutubeModule`.
 */
@Module({
  // AuthModule supplies the shared guards, AuditModule the trail every switch
  // joins in its own transaction, RateLimitModule the per-address budget of the
  // public read and YoutubeModule the channel that may be live on its own.
  imports: [AuthModule, AuditModule, RateLimitModule, YoutubeModule],
  controllers: [AdminLiveController, PublicLiveController],
  providers: [
    LiveService,
    { provide: LIVE_STREAM_REPOSITORY, useClass: PrismaLiveStreamRepository },
  ],
})
export class LiveModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // The panel's read describes an unpublished decision, and the write must
    // never be replayed from a cache.
    consumer.apply(noStoreMiddleware).forRoutes(AdminLiveController);
  }
}
