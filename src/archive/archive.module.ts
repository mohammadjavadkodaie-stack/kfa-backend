import { MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { noStoreMiddleware } from '../common/middleware/no-store.middleware';
import { RateLimitModule } from '../rate-limit/rate-limit.module';
import { AdminArchiveController } from './admin-archive.controller';
import { ARCHIVE_REPOSITORY } from './archive.repository';
import { ArchiveService } from './archive.service';
import { PrismaArchiveVideoRepository } from './prisma-archive.repository';
import { PublicArchiveController } from './public-archive.controller';
import { PublicArchiveService } from './public-archive.service';

/**
 * The archive of past broadcasts (stage 27): the public list and player page,
 * and the panel that files each video.
 */
@Module({
  // AuthModule supplies the shared guards, AuditModule the trail every write
  // joins in its own transaction, RateLimitModule the per-address budget of the
  // two public reads.
  imports: [AuthModule, AuditModule, RateLimitModule],
  controllers: [AdminArchiveController, PublicArchiveController],
  providers: [
    ArchiveService,
    PublicArchiveService,
    { provide: ARCHIVE_REPOSITORY, useClass: PrismaArchiveVideoRepository },
  ],
})
export class ArchiveModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // The panel's list must never be replayed from a cache.
    consumer.apply(noStoreMiddleware).forRoutes(AdminArchiveController);
  }
}
