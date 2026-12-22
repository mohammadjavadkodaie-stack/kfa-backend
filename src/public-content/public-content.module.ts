import { Module } from '@nestjs/common';

import { RateLimitModule } from '../rate-limit/rate-limit.module';
import { PublicContentController } from './public-content.controller';
import { PUBLIC_CONTENT_REPOSITORY } from './public-content.repository';
import { PublicContentService } from './public-content.service';
import { PrismaPublicContentRepository } from './prisma-public-content.repository';

/**
 * The public content reads (stage 24): the calendar, the stats bar, the
 * standings and the athlete directory.
 *
 * RateLimitModule supplies the per-address budget of the six public routes.
 */
@Module({
  imports: [RateLimitModule],
  controllers: [PublicContentController],
  providers: [
    PublicContentService,
    { provide: PUBLIC_CONTENT_REPOSITORY, useClass: PrismaPublicContentRepository },
  ],
})
export class PublicContentModule {}
