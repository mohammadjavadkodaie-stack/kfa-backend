import { ThrottlerStorage } from '@nestjs/throttler';
import { RATE_LIMIT_DEFAULT_LIMIT, RATE_LIMIT_DEFAULT_TTL_MS } from '../common/constants';
import { loadEnv } from '../config/env';
import { buildThrottlerModuleOptions } from './throttler.config';

const BASE_ENV: NodeJS.ProcessEnv = {
  APP_ORIGINS: 'http://localhost:3000',
  DATABASE_URL: 'postgresql://kfa_app:unit-test@127.0.0.1:5432/kfa?schema=public',
  AUDIT_HMAC_KEY: 'unit-test-audit-hmac-key-0123456789',
  RATE_LIMIT_HMAC_KEY: 'unit-test-rate-limit-hmac-key-0123456789',
};

const PROD_ENV: NodeJS.ProcessEnv = {
  ...BASE_ENV,
  APP_ORIGINS: 'https://app.example',
  NODE_ENV: 'production',
  PUBLIC_SITE_URL: 'https://app.example',
  DATABASE_URL: 'postgresql://kfa_app:unit-test@db.internal:5432/kfa?sslmode=require',
  REDIS_URL: 'rediss://:unit-test-redis-password@redis.internal:6380/0',
  // Required from stage 2.3a on; without it production refuses to boot.
  ACCESS_TOKEN_SECRET: 'unit-test-access-token-secret-0123456789abcdef',
  // Fake base64url of 32 bytes; also required from stage 3.2a on.
  TOTP_ENC_KEY: 'a2ZhLXVuaXQtdGVzdC10b3RwLWVuYy1rZXktMTIzNDU',
  // Fake base64 of 32 bytes; required from stage 4.2a on (document encryption).
  DOCUMENT_MASTER_KEY: 'a2ZhLXRlc3Qtb25seS1kb2N1bWVudC1tYXN0ZXIta2U=',
  // Required from stage 4.4a on; it signs the single-use document view links.
  DOCUMENT_VIEW_TOKEN_SECRET: 'unit-test-view-token-secret-0123456789abcdef',
  CAPTCHA_PROVIDER: 'turnstile',
  TURNSTILE_SECRET_KEY: 'unit-test-turnstile-secret-0123456789',
  TURNSTILE_EXPECTED_HOSTNAME: 'app.example',
  // Required from E2-b1 on; production refuses the fake email transport.
  EMAIL_PROVIDER: 'resend',
  RESEND_API_KEY: 'test-resend-api-key',
  EMAIL_FROM: 'no-reply@example.com',
  EMAIL_CODE_HMAC_KEY: 'unit-test-email-code-hmac-key-0123456789',
  // Required from the nightly backup script on; base64url of exactly 32 bytes.
  BACKUP_ENCRYPTION_KEY: 'a2ZhLXRlc3Qtb25seS1iYWNrdXAtZW5jLWtleS0wMDE',
  BACKUP_NOTIFY_EMAIL: 'owner@example.com',
  BACKUP_NOTIFY_EMAIL_EMERGENCY: 'owner-emergency@example.com',
};

/** The function only needs the abstract storage contract, so a stub is enough. */
const STUB_STORAGE = { increment: jest.fn() } as unknown as ThrottlerStorage;

describe('buildThrottlerModuleOptions', () => {
  it('uses the shared in-memory defaults outside production', () => {
    const options = buildThrottlerModuleOptions(loadEnv({ ...BASE_ENV, NODE_ENV: 'test' }));

    expect(options).toEqual({
      throttlers: [
        { name: 'default', ttl: RATE_LIMIT_DEFAULT_TTL_MS, limit: RATE_LIMIT_DEFAULT_LIMIT },
      ],
    });
  });

  it('also applies in development and test', () => {
    for (const nodeEnv of ['development', 'test'] as const) {
      expect(() =>
        buildThrottlerModuleOptions(loadEnv({ ...BASE_ENV, NODE_ENV: nodeEnv })),
      ).not.toThrow();
    }
  });

  it('wires the provided shared storage outside production', () => {
    const options = buildThrottlerModuleOptions(
      loadEnv({ ...BASE_ENV, NODE_ENV: 'test' }),
      STUB_STORAGE,
    );

    expect(options).toMatchObject({ storage: STUB_STORAGE });
  });

  it('refuses to boot in production without a shared storage', () => {
    const env = loadEnv({ ...PROD_ENV });

    expect(() => buildThrottlerModuleOptions(env)).toThrow(/Refusing to start/);
    expect(() => buildThrottlerModuleOptions(env)).toThrow(/Redis-backed throttler store/);
  });

  it('accepts production once a shared storage is provided', () => {
    const options = buildThrottlerModuleOptions(loadEnv({ ...PROD_ENV }), STUB_STORAGE);

    expect(options).toMatchObject({
      storage: STUB_STORAGE,
      throttlers: [
        { name: 'default', ttl: RATE_LIMIT_DEFAULT_TTL_MS, limit: RATE_LIMIT_DEFAULT_LIMIT },
      ],
    });
  });
});
