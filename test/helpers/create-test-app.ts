import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import { Logger } from 'nestjs-pino';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import {
  ATHLETE_PROFILE_REPOSITORY,
  type AthleteProfileRepository,
} from '../../src/athlete/profile/athlete-profile.repository';
import { AuthModule } from '../../src/auth/auth.module';
import { EMAIL_CODE_STORE, type EmailCodeStore } from '../../src/auth/email/email-code.store';
import { EMAIL_PROVIDER, type EmailProvider } from '../../src/auth/email/email.provider';
import { PROOF_NONCE_STORE, type ProofNonceStore } from '../../src/auth/proof/proof-nonce.store';
import { SESSION_REPOSITORY, type SessionRepository } from '../../src/auth/session.repository';
import { TOTP_REPOSITORY, type TotpRepository } from '../../src/auth/totp/totp.repository';
import {
  BILLING_STORE,
  WEBHOOK_VERIFIERS,
  type BillingStore,
  type WebhookVerifiers,
} from '../../src/billing/billing.tokens';
import { ENV } from '../../src/config/config.module';
import type { Env } from '../../src/config/env';
import { PrismaService } from '../../src/database/prisma.service';
import {
  VIDEO_PROCESSOR,
  type VideoProcessor,
} from '../../src/athlete/media/ffmpeg/video-processor';
import { DOCUMENT_STORAGE, type DocumentStorage } from '../../src/documents/document-storage';
import { VIRUS_SCANNER } from '../../src/documents/documents.module';
import type { VirusScanner } from '../../src/documents/ingest/virus-scanner';
import {
  IDENTITY_DOCUMENT_REPOSITORY,
  type IdentityDocumentRepository,
} from '../../src/documents/records/identity-document.repository';
import {
  NOTIFICATION_REPOSITORY,
  type NotificationRepository,
} from '../../src/notifications/notification.repository';
import { RateLimitService } from '../../src/rate-limit/rate-limit.service';
import {
  STAFF_REVIEW_REPOSITORY,
  type StaffReviewRepository,
} from '../../src/staff-review/staff-review.repository';
import { SUPPORT_REPOSITORY, type SupportRepository } from '../../src/support/support.repository';
import { TestController } from './test.controller';
import { applyTestEnv, type TestEnvOverrides } from './test-env';

/**
 * Replaces the Prisma client so the API suites never open a connection. The
 * audit service is still constructed (it only stores the reference), so the DI
 * graph stays identical to production.
 */
const PRISMA_TEST_STUB = {
  $connect: (): Promise<void> => Promise.resolve(),
  $disconnect: (): Promise<void> => Promise.resolve(),
};

/**
 * Optional replacements for the default no-connection Prisma stub and for the
 * providers that need a database, Redis or a real secret.
 */
export interface CreateTestAppOptions {
  readonly prisma?: object;
  /** In-memory session store, so auth flows run without PostgreSQL. */
  readonly sessionRepository?: SessionRepository;
  /** In-memory second-factor store, so the TOTP endpoints run without PostgreSQL. */
  readonly totpRepository?: TotpRepository;
  /** Lets the email proof service keep nonces without Redis. */
  readonly proofNonceStore?: ProofNonceStore;
  /** In-memory one-time codes, so the email flow runs without Redis. */
  readonly emailCodeStore?: EmailCodeStore;
  /** Transport fake: no message leaves the process, the code stays readable. */
  readonly emailProvider?: EmailProvider;
  /** Allows the explicit auth limits without a Redis store. */
  readonly rateLimit?: RateLimitService;
  /** In-memory profiles, so the athlete endpoints run without PostgreSQL. */
  readonly athleteProfileRepository?: AthleteProfileRepository;
  /** In-memory queue reads, so the review endpoints run without PostgreSQL. */
  readonly staffReviewRepository?: StaffReviewRepository;
  /** In-memory document rows, so the upload route runs without PostgreSQL. */
  readonly identityDocumentRepository?: IdentityDocumentRepository;
  /** In-memory inbox rows, so the notification routes run without PostgreSQL. */
  readonly notificationRepository?: NotificationRepository;
  /** In-memory object store, so no suite reaches a bucket. */
  readonly documentStorage?: DocumentStorage;
  /** A fake daemon verdict for the ingest pipeline, instead of the refusing default. */
  readonly virusScanner?: VirusScanner;
  /** Fake provider verifiers, so the webhook route runs without a real signature. */
  readonly webhookVerifiers?: WebhookVerifiers;
  /** In-memory subscription rows, so review/athlete reads run without PostgreSQL. */
  readonly billingStore?: BillingStore;
  /** In-memory support tables, so the chat routes run without PostgreSQL. */
  readonly supportRepository?: SupportRepository;
  /** A fake ffmpeg, so no suite has to transcode a real clip. */
  readonly videoProcessor?: VideoProcessor;
}

/**
 * Builds the real application (same module, same hardening as `main.ts`) and
 * adds test-only routes. `bodyParser: false` mirrors production, where the body
 * limit is registered by `configureApp`.
 *
 * `options.prisma` replaces the no-connection stub, e.g. with an in-memory
 * client, for suites that need a service (such as the audit chain) to actually
 * write rows.
 */
export async function createTestApp(
  overrides: TestEnvOverrides = {},
  options: CreateTestAppOptions = {},
): Promise<NestExpressApplication> {
  applyTestEnv(overrides);

  let builder: TestingModuleBuilder = Test.createTestingModule({
    // `AuthModule` is imported as well so the test controller can inject the
    // auth providers (`AccessPolicyService`, the session repository) that the
    // application module keeps to itself. Nest shares one instance per module.
    imports: [AppModule, AuthModule],
    controllers: [TestController],
  })
    .overrideProvider(PrismaService)
    .useValue(options.prisma ?? PRISMA_TEST_STUB);

  if (options.sessionRepository !== undefined) {
    builder = builder.overrideProvider(SESSION_REPOSITORY).useValue(options.sessionRepository);
  }

  if (options.totpRepository !== undefined) {
    builder = builder.overrideProvider(TOTP_REPOSITORY).useValue(options.totpRepository);
  }

  if (options.proofNonceStore !== undefined) {
    builder = builder.overrideProvider(PROOF_NONCE_STORE).useValue(options.proofNonceStore);
  }

  if (options.emailCodeStore !== undefined) {
    builder = builder.overrideProvider(EMAIL_CODE_STORE).useValue(options.emailCodeStore);
  }

  if (options.emailProvider !== undefined) {
    builder = builder.overrideProvider(EMAIL_PROVIDER).useValue(options.emailProvider);
  }

  if (options.rateLimit !== undefined) {
    builder = builder.overrideProvider(RateLimitService).useValue(options.rateLimit);
  }

  if (options.athleteProfileRepository !== undefined) {
    builder = builder
      .overrideProvider(ATHLETE_PROFILE_REPOSITORY)
      .useValue(options.athleteProfileRepository);
  }

  if (options.staffReviewRepository !== undefined) {
    builder = builder
      .overrideProvider(STAFF_REVIEW_REPOSITORY)
      .useValue(options.staffReviewRepository);
  }

  if (options.identityDocumentRepository !== undefined) {
    builder = builder
      .overrideProvider(IDENTITY_DOCUMENT_REPOSITORY)
      .useValue(options.identityDocumentRepository);
  }

  if (options.notificationRepository !== undefined) {
    builder = builder
      .overrideProvider(NOTIFICATION_REPOSITORY)
      .useValue(options.notificationRepository);
  }

  if (options.videoProcessor !== undefined) {
    builder = builder.overrideProvider(VIDEO_PROCESSOR).useValue(options.videoProcessor);
  }

  if (options.supportRepository !== undefined) {
    builder = builder.overrideProvider(SUPPORT_REPOSITORY).useValue(options.supportRepository);
  }

  if (options.documentStorage !== undefined) {
    builder = builder.overrideProvider(DOCUMENT_STORAGE).useValue(options.documentStorage);
  }

  if (options.virusScanner !== undefined) {
    builder = builder.overrideProvider(VIRUS_SCANNER).useValue(options.virusScanner);
  }

  if (options.webhookVerifiers !== undefined) {
    builder = builder.overrideProvider(WEBHOOK_VERIFIERS).useValue(options.webhookVerifiers);
  }

  if (options.billingStore !== undefined) {
    builder = builder.overrideProvider(BILLING_STORE).useValue(options.billingStore);
  }

  const moduleRef = await builder.compile();

  const app = moduleRef.createNestApplication<NestExpressApplication>({
    bodyParser: false,
    bufferLogs: true,
  });

  app.useLogger(app.get(Logger));
  configureApp(app, app.get<Env>(ENV));

  await app.init();

  return app;
}
