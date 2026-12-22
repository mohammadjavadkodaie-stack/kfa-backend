import { Module } from '@nestjs/common';
import { PrismaModule } from '../database/prisma.module';
import { PrismaSiteLockRepository } from './prisma-site-lock.repository';
import { SITE_LOCK_REPOSITORY } from './site-lock.repository';
import { SiteLockService } from './site-lock.service';

/**
 * The global site lock (Stage 12.4b).
 *
 * Deliberately not `@Global()`: the switch is a shared fact, but every module
 * that acts on it (the emergency routes, the ordinary sign-in, the middleware in
 * `configureApp`) names this import explicitly, so where the lock is honoured is
 * visible from the module graph.
 */
@Module({
  imports: [PrismaModule],
  providers: [
    { provide: SITE_LOCK_REPOSITORY, useClass: PrismaSiteLockRepository },
    SiteLockService,
  ],
  exports: [SiteLockService],
})
export class SiteLockModule {}
