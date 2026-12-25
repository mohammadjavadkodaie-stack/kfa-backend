import { MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { noStoreMiddleware } from '../common/middleware/no-store.middleware';
import { RateLimitModule } from '../rate-limit/rate-limit.module';
import { TranslationsModule } from '../translations/translations.module';
import { AdminSeasonChampionController } from './admin-season-champion.controller';
import { PrismaSeasonChampionRepository } from './prisma-season-champion.repository';
import { PublicSeasonChampionController } from './public-season-champion.controller';
import { SEASON_CHAMPION_REPOSITORY } from './season-champion.repository';
import { SeasonChampionService } from './season-champion.service';

/**
 * The home page's season-champion card (stage 23): the one athlete the page
 * holds up, the panel that picks them and the picker's search.
 *
 * AuthModule supplies the shared guards, AuditModule the trail every write joins
 * in its own transaction, RateLimitModule the per-address budget of the public
 * read.
 */
@Module({
  imports: [AuthModule, AuditModule, RateLimitModule, TranslationsModule],
  controllers: [AdminSeasonChampionController, PublicSeasonChampionController],
  providers: [
    SeasonChampionService,
    { provide: SEASON_CHAMPION_REPOSITORY, useClass: PrismaSeasonChampionRepository },
  ],
})
export class SeasonChampionModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // The panel's read names an unpublished pick, and a write must never be
    // replayed from a cache.
    consumer.apply(noStoreMiddleware).forRoutes(AdminSeasonChampionController);
  }
}
