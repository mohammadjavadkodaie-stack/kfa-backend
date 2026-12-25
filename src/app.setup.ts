import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import type { Env } from './config/env';
import { REQUEST_ID_HEADER, requestIdMiddleware } from './common/middleware/request-id.middleware';
import { createBodyParserErrorHandler } from './common/middleware/body-parser-error.middleware';
import { createRawBodyMiddleware } from './common/middleware/raw-body.middleware';
import {
  BILLING_WEBHOOK_MAX_BODY_BYTES,
  BILLING_WEBHOOK_PATH,
} from './billing/billing-webhook.controller';
import {
  DOCUMENT_UPLOAD_MEDIA_TYPES,
  DOCUMENT_UPLOAD_PATH,
} from './documents/document-upload.controller';
import {
  PROFILE_PHOTO_MEDIA_TYPES,
  PROFILE_PHOTOS_UPLOAD_PATH,
} from './athlete/photos/profile-photos.controller';
import { MAX_UPLOAD_BYTES } from './documents/ingest/ingest.constants';
import { MAX_PROFILE_PHOTO_BYTES } from './athlete/photos/profile-photo.dto';
import { MAX_VIDEO_BYTES } from './athlete/media/media.constants';
import { createSiteLockMiddleware } from './site-lock/site-lock.middleware';
import { SiteLockService } from './site-lock/site-lock.service';
import {
  SUPPORT_ATTACHMENT_MEDIA_TYPES,
  SUPPORT_ATTACHMENT_UPLOAD_PATH,
} from './support/support-attachments.controller';
import { VIDEO_UPLOAD_MEDIA_TYPES, VIDEO_UPLOAD_PATH } from './athlete/media/videos.controller';
import { HERO_IMAGE_MEDIA_TYPES } from './hero/hero.constants';
import { MAX_HERO_IMAGE_BYTES } from './hero/hero.constants';
import { COMPANY_LOGO_MEDIA_TYPES, MAX_COMPANY_LOGO_BYTES } from './company/company-logo.dto';
import { MAX_NEWS_IMAGE_BYTES, NEWS_IMAGE_MEDIA_TYPES } from './news/news-image.dto';
import { MAX_MEMBER_PHOTO_BYTES, MEMBER_PHOTO_MEDIA_TYPES } from './members/member-photo.dto';

/** Explicit CORS allowlists - no wildcards, no reflection of arbitrary origins. */
export const CORS_ALLOWED_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const;
export const CORS_ALLOWED_HEADERS = [
  'Content-Type',
  'Authorization',
  'X-Request-Id',
  // Device fingerprint used by the OTP endpoints; without it browsers fail
  // preflight and the device-scoped throttles never engage.
  'X-Device-Key',
] as const;
export const CORS_MAX_AGE_SECONDS = 600;

/**
 * HTTP hardening shared by `main.ts` and the tests.
 *
 * Middleware order is intentional:
 * request id -> helmet -> CORS -> the raw reader bound to the webhook route ->
 * body parsers (JSON, urlencoded, and the raw parser bound to the document
 * upload route) -> body-parser error mapper.
 */
export function configureApp(app: NestExpressApplication, env: Env): void {
  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUSTED_PROXY_COUNT > 0 ? env.TRUSTED_PROXY_COUNT : false);

  app.use(requestIdMiddleware);
  app.use(helmet());
  app.enableCors({
    origin: [...env.APP_ORIGINS],
    credentials: true,
    methods: [...CORS_ALLOWED_METHODS],
    allowedHeaders: [...CORS_ALLOWED_HEADERS],
    exposedHeaders: [REQUEST_ID_HEADER],
    maxAge: CORS_MAX_AGE_SECONDS,
    optionsSuccessStatus: 204,
  });

  // Stage 12.4b: the global site lock runs before every parser and every guard,
  // so a locked request is refused before its body is read or its token is
  // verified. Only liveness, `/emergency/*` and `POST /auth/signin` get past it.
  app.use(createSiteLockMiddleware(app.get(SiteLockService)));

  // The webhook route takes its body as raw JSON, so it gets its own reader in
  // front of the JSON parser: the bytes a provider signed are kept exactly, and
  // the request is marked so the JSON parser does not read the stream again.
  // The cap is smaller than the global one because a notification is small.
  app.use(
    `/${BILLING_WEBHOOK_PATH}`,
    createRawBodyMiddleware({
      mediaTypes: ['application/json'],
      limitBytes: BILLING_WEBHOOK_MAX_BODY_BYTES,
      markBodyParsed: true,
    }),
  );

  app.useBodyParser('json', { limit: env.BODY_LIMIT_BYTES });
  app.useBodyParser('urlencoded', { extended: false, limit: env.BODY_LIMIT_BYTES });

  // The document upload route takes the file as the body, so it gets its own raw
  // parser bound to that one path. The JSON limit above stays as small as it is
  // for every other route, and an oversized upload is refused by the parser
  // itself (generic 413) before it is buffered, not after. A media type outside
  // the list is not read at all - the handler turns that into a 415.
  app.use(
    DOCUMENT_UPLOAD_PATH,
    createRawBodyMiddleware({
      mediaTypes: DOCUMENT_UPLOAD_MEDIA_TYPES,
      limitBytes: MAX_UPLOAD_BYTES,
    }),
  );

  // The profile-photo upload is a file body too, so it gets the same reader and
  // its own 50 MiB cap, bound to its own path. The family is tested on the bytes
  // by the pipeline; this list only decides which requests are buffered at all.
  app.use(
    PROFILE_PHOTOS_UPLOAD_PATH,
    createRawBodyMiddleware({
      mediaTypes: PROFILE_PHOTO_MEDIA_TYPES,
      limitBytes: MAX_PROFILE_PHOTO_BYTES,
    }),
  );

  // A support attachment is a file body too - the same reader, the same 10 MiB
  // cap, bound to its own path. The two image types are the only ones the
  // pipeline accepts; anything else is refused before it is buffered.
  app.use(
    SUPPORT_ATTACHMENT_UPLOAD_PATH,
    createRawBodyMiddleware({
      mediaTypes: SUPPORT_ATTACHMENT_MEDIA_TYPES,
      limitBytes: MAX_UPLOAD_BYTES,
    }),
  );

  // A video clip is the largest body this API reads: 50 MiB, bound to its own
  // path, and only for the two containers the pipeline can re-encode.
  app.use(
    VIDEO_UPLOAD_PATH,
    createRawBodyMiddleware({
      mediaTypes: VIDEO_UPLOAD_MEDIA_TYPES,
      limitBytes: MAX_VIDEO_BYTES,
    }),
  );

  // A hero picture is a file body too: the same reader, its own 4 MiB cap,
  // bound to the panel's slide routes. Only the two image types are buffered,
  // so the JSON routes under the same prefix pass through untouched.
  app.use(
    '/admin/hero/slides',
    createRawBodyMiddleware({
      mediaTypes: HERO_IMAGE_MEDIA_TYPES,
      limitBytes: MAX_HERO_IMAGE_BYTES,
    }),
  );

  // A company logo is a file body too: the same reader, its own 2 MiB cap,
  // bound to the staff company routes. Only the three image types are buffered,
  // so the JSON writes under the same prefix pass through untouched.
  app.use(
    '/staff/companies',
    createRawBodyMiddleware({
      mediaTypes: COMPANY_LOGO_MEDIA_TYPES,
      limitBytes: MAX_COMPANY_LOGO_BYTES,
    }),
  );

  // A news picture is a file body too: the same reader, its own 2 MiB cap,
  // bound to the panel's news routes. Only the three image types are buffered,
  // so the JSON writes under the same prefix pass through untouched.
  app.use(
    '/admin/news',
    createRawBodyMiddleware({
      mediaTypes: NEWS_IMAGE_MEDIA_TYPES,
      limitBytes: MAX_NEWS_IMAGE_BYTES,
    }),
  );

  // A member portrait is a file body too: the same reader, its own 2 MiB cap,
  // bound to the panel's member routes. Only the three image types are
  // buffered, so the JSON writes under the same prefix pass through untouched.
  app.use(
    '/admin/members',
    createRawBodyMiddleware({
      mediaTypes: MEMBER_PHOTO_MEDIA_TYPES,
      limitBytes: MAX_MEMBER_PHOTO_BYTES,
    }),
  );

  app.use(createBodyParserErrorHandler(app.get(Logger)));

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
}
