import { MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { TotpModule } from '../auth/totp/totp.module';
import { noStoreMiddleware } from '../common/middleware/no-store.middleware';
import { OwnershipModule } from '../ownership/ownership.module';
import { AdminUsersController } from './admin-users.controller';
import { AdminUsersService } from './admin-users.service';

@Module({
  // TotpModule supplies the credential store the owner reset deletes from;
  // OwnershipModule the owner alert channel every privileged change reports to.
  imports: [AuthModule, AuditModule, TotpModule, OwnershipModule],
  controllers: [AdminUsersController],
  providers: [AdminUsersService],
  exports: [AdminUsersService],
})
export class AdminUsersModule implements NestModule {
  /**
   * A page of accounts is every address at once: no proxy or browser may cache
   * an answer, refusals included.
   */
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(noStoreMiddleware).forRoutes(AdminUsersController);
  }
}
