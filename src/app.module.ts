import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { LoggerModule } from 'nestjs-pino';
import { AdminUsersModule } from './admin/admin-users.module';
import { ArchiveModule } from './archive/archive.module';
import { AthleteModule } from './athlete/athlete.module';
import { AthleteMediaModule } from './athlete/media/media.module';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { AuthGuard } from './auth/guards/auth.guard';
import { RolesGuard } from './auth/guards/roles.guard';
import { StaffGateGuard } from './auth/totp/staff-gate.guard';
import { StepUpGuard } from './auth/totp/step-up.guard';
import { BillingModule } from './billing/billing.module';
import { CompanyModule } from './company/company.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { AppConfigModule, ENV } from './config/config.module';
import type { Env } from './config/env';
import { PrismaModule } from './database/prisma.module';
import { DocumentsModule } from './documents/documents.module';
import { HealthModule } from './health/health.module';
import { LiveModule } from './live/live.module';
import { HeroModule } from './hero/hero.module';
import { buildPinoParams } from './logging/pino.config';
import { MembershipModule } from './membership/membership.module';
import { MembersModule } from './members/members.module';
import { NewsModule } from './news/news.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PublicContentModule } from './public-content/public-content.module';
import { RateLimitModule } from './rate-limit/rate-limit.module';
import { RankingModule } from './ranking/ranking.module';
import { SeasonChampionModule } from './season-champion/season-champion.module';
import { SecurityAlertsModule } from './security-alerts/security-alerts.module';
import { SiteLockModule } from './site-lock/site-lock.module';
import { StaffPhotoReviewModule } from './staff-photo-review/staff-photo-review.module';
import { StaffReviewModule } from './staff-review/staff-review.module';
import { SupportModule } from './support/support.module';
import { TranslationsModule } from './translations/translations.module';
import { VideoReviewModule } from './staff-video-review/video-review.module';
import { YoutubeModule } from './youtube/youtube.module';

@Module({
  imports: [
    AppConfigModule,
    LoggerModule.forRootAsync<Request, Response>({
      inject: [ENV],
      useFactory: (env: Env) => buildPinoParams(env),
    }),
    RateLimitModule,
    PrismaModule,
    SiteLockModule,
    AuditModule,
    AuthModule,
    AdminUsersModule,
    AthleteModule,
    AthleteMediaModule,
    DocumentsModule,
    NotificationsModule,
    StaffReviewModule,
    StaffPhotoReviewModule,
    VideoReviewModule,
    RankingModule,
    CompanyModule,
    BillingModule,
    SupportModule,
    LiveModule,
    HeroModule,
    ArchiveModule,
    YoutubeModule,
    NewsModule,
    MembersModule,
    SeasonChampionModule,
    MembershipModule,
    PublicContentModule,
    TranslationsModule,
    HealthModule,
    SecurityAlertsModule,
  ],
  providers: [
    // Order matters: throttle before authenticating so unauthenticated floods
    // are still rate limited; StaffGateGuard sits right after the token check so
    // no role or step-up decision ever sees a staff session that never proved a
    // second factor; RolesGuard then reads the principal AuthGuard already
    // loaded, and StepUpGuard runs last, so it only ever sees a staff principal.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: StaffGateGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: StepUpGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
