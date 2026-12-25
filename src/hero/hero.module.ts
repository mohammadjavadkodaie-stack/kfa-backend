import { MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { noStoreMiddleware } from '../common/middleware/no-store.middleware';
import { RateLimitModule } from '../rate-limit/rate-limit.module';
import { TranslationsModule } from '../translations/translations.module';
import { AdminHeroController } from './admin-hero.controller';
import { HERO_SLIDE_REPOSITORY } from './hero.repository';
import { HeroService } from './hero.service';
import { PrismaHeroSlideRepository } from './prisma-hero.repository';
import { PublicHeroController } from './public-hero.controller';

/**
 * The home page hero slides (stage 22): the carousel the public page reads and
 * the panel that writes it.
 *
 * AuthModule supplies the shared guards, AuditModule the trail every write joins
 * in its own transaction, RateLimitModule the per-address budget of the two
 * public reads.
 */
@Module({
  imports: [AuthModule, AuditModule, RateLimitModule, TranslationsModule],
  controllers: [AdminHeroController, PublicHeroController],
  providers: [HeroService, { provide: HERO_SLIDE_REPOSITORY, useClass: PrismaHeroSlideRepository }],
})
export class HeroModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // The panel's list describes unpublished slides, and a write must never be
    // replayed from a cache.
    consumer.apply(noStoreMiddleware).forRoutes(AdminHeroController);
  }
}
