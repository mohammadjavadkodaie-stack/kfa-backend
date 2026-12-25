import { MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { noStoreMiddleware } from '../common/middleware/no-store.middleware';
import { RateLimitModule } from '../rate-limit/rate-limit.module';
import { AdminMembersController } from './admin-members.controller';
import { MEMBER_REPOSITORY } from './member.repository';
import { MembersService } from './members.service';
import { PrismaMemberRepository } from './prisma-member.repository';
import { PublicMembersController } from './public-members.controller';
import { PublicMembersService } from './public-members.service';

/**
 * The KFA board members (stage 30): the public board and profile pages, and the
 * panel that writes each member in four languages and their optional portrait.
 */
@Module({
  // AuthModule supplies the shared guards, AuditModule the trail every write
  // joins in its own transaction, RateLimitModule the per-address budget of the
  // public reads.
  imports: [AuthModule, AuditModule, RateLimitModule],
  controllers: [AdminMembersController, PublicMembersController],
  providers: [
    MembersService,
    PublicMembersService,
    { provide: MEMBER_REPOSITORY, useClass: PrismaMemberRepository },
  ],
})
export class MembersModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // The panel's list and reads must never be replayed from a cache.
    consumer.apply(noStoreMiddleware).forRoutes(AdminMembersController);
  }
}
