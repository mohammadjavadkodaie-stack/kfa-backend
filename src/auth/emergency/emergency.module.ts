import { Module } from '@nestjs/common';
import { SiteLockModule } from '../../site-lock/site-lock.module';
import { EmergencyAuthService } from './emergency-auth.service';
import { EmergencyController } from './emergency.controller';
import { EmergencyGuard } from './emergency.guard';

/**
 * Emergency owner login (Stage 12.4a): the guard, the routes it opens, and the
 * service the ordinary sign-in calls before it ever looks at an account.
 *
 * `ENV` comes from the global config module, so nothing else has to be wired
 * here. The service is exported because `AuthModule` is the one that needs it.
 */
@Module({
  // The site lock (Stage 12.4b) is the one thing these routes drive.
  imports: [SiteLockModule],
  controllers: [EmergencyController],
  providers: [EmergencyAuthService, EmergencyGuard],
  exports: [EmergencyAuthService],
})
export class EmergencyModule {}
