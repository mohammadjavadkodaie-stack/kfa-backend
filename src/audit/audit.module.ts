import { MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { noStoreMiddleware } from '../common/middleware/no-store.middleware';
import { PrismaModule } from '../database/prisma.module';
import { AuditReadController } from './audit-read.controller';
import { AuditReadService } from './audit-read.service';
import { AuditService } from './audit.service';

@Module({
  imports: [PrismaModule],
  controllers: [AuditReadController],
  providers: [AuditService, AuditReadService],
  exports: [AuditService],
})
export class AuditModule implements NestModule {
  /** One page of the trail names other accounts: nothing may cache it. */
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(noStoreMiddleware).forRoutes(AuditReadController);
  }
}
