import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { InMemoryDocumentStorage } from '../../src/documents/in-memory-document-storage';
import { FakeVirusScanner } from '../../src/documents/ingest/testing/fake-virus-scanner';
import { InMemorySupportRepository } from '../../src/support/testing/in-memory-support';
import type { RateLimitService } from '../../src/rate-limit/rate-limit.service';
import { createAdminHarness } from './admin-harness';
import { InMemoryNotificationRepository } from './in-memory-notifications';
import type { TestEnvOverrides } from './test-env';

export interface SupportHarnessOptions {
  /** Share one to inspect exactly what the routes wrote. */
  readonly support?: InMemorySupportRepository;
  readonly notifications?: InMemoryNotificationRepository;
  readonly rateLimit?: RateLimitService;
  readonly env?: TestEnvOverrides;
}

export interface RawUploadInput {
  readonly token?: string;
  /** Raw query string, so a test can send one this API does not accept. */
  readonly query: string;
  readonly body: Buffer | string;
  readonly contentType?: string;
}

/**
 * `POST /support/attachments?message=...` with the file as the raw body, against
 * any built application.
 */
export function supportUploadTo(app: INestApplication, input: RawUploadInput) {
  const call = request(app.getHttpServer()).post(`/support/attachments?${input.query}`);
  const authorized =
    input.token === undefined ? call : call.set('Authorization', `Bearer ${input.token}`);
  const typed =
    input.contentType === undefined
      ? authorized
      : authorized.set('Content-Type', input.contentType);

  return typed.send(input.body);
}

/**
 * The fixture the support suites share: the real application over in-memory
 * support tables, an in-memory inbox, an in-memory bucket and a fake scanner, so
 * no suite needs PostgreSQL, S3, clamd or Redis.
 */
export async function createSupportHarness(
  prefix = 'support',
  options: SupportHarnessOptions = {},
) {
  const support = options.support ?? new InMemorySupportRepository();
  const notifications = options.notifications ?? new InMemoryNotificationRepository();
  const storage = new InMemoryDocumentStorage();
  const scanner = new FakeVirusScanner('clean');

  const base = await createAdminHarness(
    prefix,
    {
      supportRepository: support,
      notificationRepository: notifications,
      documentStorage: storage,
      virusScanner: scanner,
      ...(options.rateLimit === undefined ? {} : { rateLimit: options.rateLimit }),
    },
    options.env ?? {},
  );

  const upload = (input: RawUploadInput) => supportUploadTo(base.app, input);

  return { ...base, support, notifications, storage, scanner, upload };
}

export type SupportHarness = Awaited<ReturnType<typeof createSupportHarness>>;
