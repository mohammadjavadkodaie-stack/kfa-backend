import { Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AuditModule } from '../../audit/audit.module';
import { DocumentsModule } from '../../documents/documents.module';
import { RateLimitModule } from '../../rate-limit/rate-limit.module';
import {
  AthleteContentRulesController,
  PublicContentRulesController,
} from './content-rules.controller';
import {
  CONTENT_RULES_REPOSITORY,
  ContentRulesService,
  PrismaContentRulesRepository,
} from './content-rules';
import { SystemVideoProcessor } from './ffmpeg/system-video-processor';
import { VIDEO_PROCESSOR, type VideoProcessor } from './ffmpeg/video-processor';
import { PrismaVideoRepository } from './prisma-video.repository';
import { PublicVideosController } from './public-videos.controller';
import { VideoSocialController } from './video-social.controller';
import { VIDEO_REPOSITORY } from './video.repository';
import { VideosController } from './videos.controller';
import { VideosService } from './videos.service';

/**
 * Athlete media (stage 17): video clips, their people, and the content rules.
 *
 * DocumentsModule supplies the one encryption and storage seam the clips reuse,
 * AuditModule the trail, RateLimitModule the per-user and per-address counters.
 * The ffmpeg processor is the only new seam: a capped child process in production
 * and a fake in every test.
 */
@Module({
  imports: [AuditModule, DocumentsModule, RateLimitModule],
  controllers: [
    VideosController,
    PublicVideosController,
    VideoSocialController,
    PublicContentRulesController,
    AthleteContentRulesController,
  ],
  providers: [
    VideosService,
    { provide: VIDEO_REPOSITORY, useClass: PrismaVideoRepository },
    {
      provide: VIDEO_PROCESSOR,
      inject: [PinoLogger],
      useFactory: (logger: PinoLogger): VideoProcessor => new SystemVideoProcessor(logger),
    },
    ContentRulesService,
    { provide: CONTENT_RULES_REPOSITORY, useClass: PrismaContentRulesRepository },
  ],
  exports: [VideosService, VIDEO_REPOSITORY, ContentRulesService],
})
export class AthleteMediaModule {}
