import { MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { noStoreMiddleware } from '../common/middleware/no-store.middleware';
import { RateLimitModule } from '../rate-limit/rate-limit.module';
import { AdminNewsController } from './admin-news.controller';
import { NEWS_REPOSITORY } from './news.repository';
import { NewsService } from './news.service';
import { PrismaNewsRepository } from './prisma-news.repository';
import { PublicNewsController } from './public-news.controller';
import { PublicNewsService } from './public-news.service';

/**
 * The news page (stage 28): the public list and article page, and the panel
 * that writes each item in four languages and its optional picture.
 */
@Module({
  // AuthModule supplies the shared guards, AuditModule the trail every write
  // joins in its own transaction, RateLimitModule the per-address budget of the
  // public reads.
  imports: [AuthModule, AuditModule, RateLimitModule],
  controllers: [AdminNewsController, PublicNewsController],
  providers: [
    NewsService,
    PublicNewsService,
    { provide: NEWS_REPOSITORY, useClass: PrismaNewsRepository },
  ],
})
export class NewsModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // The panel's list and reads must never be replayed from a cache.
    consumer.apply(noStoreMiddleware).forRoutes(AdminNewsController);
  }
}
