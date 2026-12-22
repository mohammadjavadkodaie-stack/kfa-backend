import { MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { noStoreMiddleware } from '../common/middleware/no-store.middleware';
import { DocumentsModule } from '../documents/documents.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { RateLimitModule } from '../rate-limit/rate-limit.module';
import { PrismaSupportRepository } from './prisma-support.repository';
import { SupportAdminController } from './support-admin.controller';
import { SupportAttachmentsController } from './support-attachments.controller';
import { SupportAttachmentsService } from './support-attachments.service';
import { SupportController } from './support.controller';
import { SUPPORT_NOTICES, SupportNoticeService } from './support-notices';
import { SUPPORT_REPOSITORY } from './support.repository';
import { SupportService } from './support.service';

/**
 * Support chat (stage 16).
 *
 * DocumentsModule is imported for the one ingest, encryption and storage pipeline
 * that already exists; NotificationsModule for the two notices; AuditModule for
 * the claim, the close and an owner's read; RateLimitModule for the per-user
 * budgets. Nothing here re-implements a decision another module already makes.
 */
@Module({
  imports: [AuditModule, DocumentsModule, NotificationsModule, RateLimitModule],
  controllers: [SupportController, SupportAttachmentsController, SupportAdminController],
  providers: [
    SupportService,
    SupportAttachmentsService,
    { provide: SUPPORT_REPOSITORY, useClass: PrismaSupportRepository },
    { provide: SUPPORT_NOTICES, useClass: SupportNoticeService },
  ],
})
export class SupportModule implements NestModule {
  /**
   * Every answer here describes a private conversation or a short-lived link, so
   * none of it is ever cacheable - set for the whole controllers, which also
   * covers the guard refusals.
   */
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(noStoreMiddleware)
      .forRoutes(SupportController, SupportAttachmentsController, SupportAdminController);
  }
}
