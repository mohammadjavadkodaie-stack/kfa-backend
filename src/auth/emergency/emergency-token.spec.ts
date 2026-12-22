import { createHmac } from 'node:crypto';
import { signAccessToken, verifyAccessToken } from '../token/access-token';
import {
  EMERGENCY_TOKEN_TTL_SECONDS,
  signEmergencyToken,
  verifyEmergencyToken,
} from './emergency-token';

const SECRET = 'unit-test-emergency-token-secret-0123456789';
const IAT = 1_700_000_000;
const USER_ID = '3f1d6f2e-0c4a-4a5f-9d3b-2f6a1c8e5b70';
const SESSION_ID = 'b7c2a9d4-1e5f-4a3b-8c6d-9e0f1a2b3c4d';

/** Builds a token by hand, so a header or payload the module never emits can be tried. */
function forge(
  secret: string,
  payload: Record<string, unknown>,
  header: Record<string, unknown> = { alg: 'HS256', typ: 'JWT' },
): string {
  const encode = (value: unknown): string =>
    Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
  const head = encode(header);
  const body = encode(payload);
  const signature = createHmac('sha256', secret)
    .update(`${head}.${body}`, 'utf8')
    .digest('base64url');

  return `${head}.${body}.${signature}`;
}

const sign = (issuedAtSeconds = IAT, secret = SECRET): string =>
  signEmergencyToken({ secret, issuedAtSeconds, ttlSeconds: EMERGENCY_TOKEN_TTL_SECONDS });

describe('signEmergencyToken', () => {
  it('marks the token, dates it and gives it the fixed lifetime', () => {
    const claims = verifyEmergencyToken({ secret: SECRET, token: sign(), nowSeconds: IAT });

    expect(claims?.typ).toBe('emergency');
    expect(claims?.iat).toBe(IAT);
    expect(claims?.exp).toBe(IAT + EMERGENCY_TOKEN_TTL_SECONDS);
  });

  it('gives two tokens issued in the same second different ids', () => {
    const first = verifyEmergencyToken({ secret: SECRET, token: sign(), nowSeconds: IAT });
    const second = verifyEmergencyToken({ secret: SECRET, token: sign(), nowSeconds: IAT });

    expect(first?.jti).toBeDefined();
    expect(first?.jti).not.toBe(second?.jti);
  });
});

describe('verifyEmergencyToken', () => {
  it('accepts a fresh token', () => {
    expect(verifyEmergencyToken({ secret: SECRET, token: sign(), nowSeconds: IAT })).not.toBeNull();
  });

  it('rejects an expired token', () => {
    expect(
      verifyEmergencyToken({
        secret: SECRET,
        token: sign(),
        nowSeconds: IAT + EMERGENCY_TOKEN_TTL_SECONDS,
      }),
    ).toBeNull();
  });

  it('rejects a token signed with another secret', () => {
    expect(
      verifyEmergencyToken({
        secret: SECRET,
        token: sign(IAT, 'another-secret-0123456789'),
        nowSeconds: IAT,
      }),
    ).toBeNull();
  });

  it('rejects a tampered signature', () => {
    const [head, body] = sign().split('.');

    expect(
      verifyEmergencyToken({ secret: SECRET, token: `${head}.${body}.AAAA`, nowSeconds: IAT }),
    ).toBeNull();
  });

  it('rejects a tampered payload', () => {
    const parts = sign().split('.');
    const changed = Buffer.from(
      JSON.stringify({ typ: 'emergency', jti: '1', iat: IAT, exp: IAT + 999_999 }),
      'utf8',
    ).toString('base64url');

    expect(
      verifyEmergencyToken({
        secret: SECRET,
        token: `${parts[0]}.${changed}.${parts[2]}`,
        nowSeconds: IAT,
      }),
    ).toBeNull();
  });

  it('rejects a token with another payload marker', () => {
    const token = forge(SECRET, { typ: 'access', jti: USER_ID, iat: IAT, exp: IAT + 60 });

    expect(verifyEmergencyToken({ secret: SECRET, token, nowSeconds: IAT })).toBeNull();
  });

  it('rejects a token claiming another algorithm', () => {
    const token = forge(
      SECRET,
      { typ: 'emergency', jti: USER_ID, iat: IAT, exp: IAT + 60 },
      { alg: 'none', typ: 'JWT' },
    );

    expect(verifyEmergencyToken({ secret: SECRET, token, nowSeconds: IAT })).toBeNull();
  });

  it('rejects junk and over-long input without throwing', () => {
    for (const token of ['', 'x', 'a.b', 'a.b.c.d', 'x'.repeat(5_000), null, 42, undefined]) {
      expect(verifyEmergencyToken({ secret: SECRET, token, nowSeconds: IAT })).toBeNull();
    }
  });
});

describe('the two token families', () => {
  it('never accepts a normal access token, even under the same secret', () => {
    const access = signAccessToken({
      secret: SECRET,
      userId: USER_ID,
      sessionId: SESSION_ID,
      issuedAtSeconds: IAT,
      ttlSeconds: 600,
    });

    expect(verifyEmergencyToken({ secret: SECRET, token: access, nowSeconds: IAT })).toBeNull();
  });

  it('never lets the access-token verifier accept an emergency token', () => {
    expect(verifyAccessToken({ secret: SECRET, token: sign(), nowSeconds: IAT })).toBeNull();
  });
});
