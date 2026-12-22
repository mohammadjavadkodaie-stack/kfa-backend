import { Module, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import { AthleteMediaModule } from '../athlete/media/media.module';
import { noStoreMiddleware } from '../common/middleware/no-store.middleware';
import { VideoReviewController } from './video-review.controller';

/** The clip moderation queue: the media module's repository and service, nothing new. */
@Module({
  imports: [AthleteMediaModule],
  controllers: [VideoReviewController],
})
export class VideoReviewModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(noStoreMiddleware).forRoutes(VideoReviewController);
  }
}
