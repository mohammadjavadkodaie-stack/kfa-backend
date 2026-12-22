import { createHmac } from 'node:crypto';
import {
  issueSupportDownloadToken,
  SUPPORT_DOWNLOAD_TTL_SECONDS,
  verifySupportDownloadToken,
} from './support-download-token';

const SECRET = 'test-only-support-download-secret-0123456789';
const OTHER_SECRET = 'test-only-support-download-secret-9876543210';
const NOW = Date.UTC(2026, 11, 5, 10, 0, 0);
const ATTACHMENT = '11111111-1111-4111-8111-111111111111';
const VIEWER = '22222222-2222-4222-8222-222222222222';

describe('support download token', () => {
  it('round-trips the claims and reports the lifetime', () => {
    const issued = issueSupportDownloadToken({
      secret: SECRET,
      attachmentId: ATTACHMENT,
      viewerUserId: VIEWER,
      nowMs: NOW,
    });

    expect(issued.expiresInSeconds).toBe(SUPPORT_DOWNLOAD_TTL_SECONDS);
    const claims = verifySupportDownloadToken({ secret: SECRET, token: issued.token, nowMs: NOW });

    expect(claims).not.toBeNull();
    expect(claims?.nonce).toMatch(/^[A-Za-z0-9_-]{22}$/u);
    expect(claims?.attachmentId).toBe(ATTACHMENT);
    expect(claims?.viewerUserId).toBe(VIEWER);
    expect(claims?.exp).toBe(Math.floor(NOW / 1_000) + SUPPORT_DOWNLOAD_TTL_SECONDS);
  });

  it('stops being usable exactly when it says so', () => {
    const issued = issueSupportDownloadToken({
      secret: SECRET,
      attachmentId: ATTACHMENT,
      viewerUserId: VIEWER,
      nowMs: NOW,
    });
    const atExpiry = (Math.floor(NOW / 1_000) + SUPPORT_DOWNLOAD_TTL_SECONDS) * 1_000;

    expect(
      verifySupportDownloadToken({ secret: SECRET, token: issued.token, nowMs: atExpiry - 1 }),
    ).not.toBeNull();
    expect(
      verifySupportDownloadToken({ secret: SECRET, token: issued.token, nowMs: atExpiry }),
    ).toBeNull();
  });

  it('refuses a tampered payload, a foreign secret and a malformed token', () => {
    const issued = issueSupportDownloadToken({
      secret: SECRET,
      attachmentId: ATTACHMENT,
      viewerUserId: VIEWER,
      nowMs: NOW,
    });
    const [payload, signature] = issued.token.split('.') as [string, string];
    const forged = Buffer.from(
      JSON.stringify({
        v: 1,
        s: 'support_attachment',
        nonce: 'a'.repeat(22),
        attachmentId: '33333333-3333-4333-8333-333333333333',
        viewerUserId: VIEWER,
        exp: Math.floor(NOW / 1_000) + 600,
      }),
      'utf8',
    ).toString('base64url');

    for (const token of [
      `${forged}.${signature}`,
      `${payload}.${'a'.repeat(43)}`,
      'not-a-token',
      '',
      `${payload}.${signature}.extra`,
    ]) {
      expect(verifySupportDownloadToken({ secret: SECRET, token, nowMs: NOW })).toBeNull();
    }

    expect(
      verifySupportDownloadToken({ secret: OTHER_SECRET, token: issued.token, nowMs: NOW }),
    ).toBeNull();
  });

  it('refuses a token minted for another family, even with the same secret', () => {
    const payload = Buffer.from(
      JSON.stringify({
        v: 1,
        s: 'document_view',
        nonce: 'a'.repeat(22),
        attachmentId: ATTACHMENT,
        viewerUserId: VIEWER,
        exp: Math.floor(NOW / 1_000) + 600,
      }),
      'utf8',
    ).toString('base64url');
    const signature = createHmac('sha256', SECRET).update(payload, 'utf8').digest('base64url');

    expect(
      verifySupportDownloadToken({ secret: SECRET, token: `${payload}.${signature}`, nowMs: NOW }),
    ).toBeNull();
  });
});
