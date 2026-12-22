import { forwardRef, MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { noStoreMiddleware } from '../common/middleware/no-store.middleware';
import { NotificationsModule } from '../notifications/notifications.module';
import { SiteLockModule } from '../site-lock/site-lock.module';
import { OwnershipController } from './ownership.controller';
import { OwnerSeatsService } from './owner-seats.service';
import { OwnerAlertsService } from './owner-alerts.service';
import { OWNER_ALERTS } from './owner-alerts';
import { OwnerSiteLockController } from './site-lock.controller';

/**
 * Ownership: the one channel that tells owners about sensitive actions.
 *
 * AuthModule supplies the email transport, NotificationsModule the inbox writer.
 * Nothing here decides access; every caller is an already-audited service.
 */
@Module({
  imports: [forwardRef(() => AuthModule), NotificationsModule, AuditModule, SiteLockModule],
  controllers: [OwnershipController, OwnerSiteLockController],
  providers: [OwnerSeatsService, { provide: OWNER_ALERTS, useClass: OwnerAlertsService }],
  exports: [OWNER_ALERTS, OwnerSeatsService],
})
export class OwnershipModule implements NestModule {
  /** Two accounts, one page: nothing may cache it. */
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(noStoreMiddleware).forRoutes(OwnershipController, OwnerSiteLockController);
  }
}
