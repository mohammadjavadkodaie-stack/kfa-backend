import { MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { AthleteModule } from '../athlete/athlete.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { noStoreMiddleware } from '../common/middleware/no-store.middleware';
import { DocumentsModule } from '../documents/documents.module';
import { RateLimitModule } from '../rate-limit/rate-limit.module';
import { AdminMembershipController } from './admin-membership.controller';
import { AdminMembershipService } from './admin-membership.service';
import { AthleteMembershipController } from './athlete-membership.controller';
import { MEMBERSHIP_REPOSITORY } from './membership.repository';
import { MembershipService } from './membership.service';
import { NationalIdCipher } from './national-id';
import { PrismaMembershipRepository } from './prisma-membership.repository';
import { PublicCardController } from './public-card.controller';

/**
 * The membership card (Stage 21): the athlete's own card and its PDF, the
 * panel's competition periods and revocations, and the public verification page
 * a QR code opens.
 */
@Module({
  // AuthModule supplies the guards and the ownership check, AuditModule the trail
  // every write joins in its own transaction, DocumentsModule the envelope crypto
  // the national-id number is stored under, AthleteModule the clock and the
  // approved-photo read the card prints, RateLimitModule the public budget.
  imports: [AthleteModule, AuditModule, AuthModule, DocumentsModule, RateLimitModule],
  controllers: [AthleteMembershipController, AdminMembershipController, PublicCardController],
  providers: [
    MembershipService,
    AdminMembershipService,
    NationalIdCipher,
    { provide: MEMBERSHIP_REPOSITORY, useClass: PrismaMembershipRepository },
  ],
  exports: [MembershipService],
})
export class MembershipModule implements NestModule {
  /**
   * A card is private to its holder and a panel answer describes unpublished
   * decisions, so no answer of these routes is cacheable. The public route sets
   * its own short lifetime after its budget was spent.
   */
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(noStoreMiddleware)
      .forRoutes(AthleteMembershipController, AdminMembershipController);
  }
}
