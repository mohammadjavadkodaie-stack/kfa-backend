import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { signAccessToken } from '../token/access-token';
import { EmergencyGuard } from './emergency.guard';
import { signEmergencyToken } from './emergency-token';

const SECRET = 'unit-test-emergency-token-secret-0123456789';
const NOW = Math.floor(Date.now() / 1_000);
const USER_ID = '3f1d6f2e-0c4a-4a5f-9d3b-2f6a1c8e5b70';
const SESSION_ID = 'b7c2a9d4-1e5f-4a3b-8c6d-9e0f1a2b3c4d';

/** The only part of a request this guard reads. */
function context(authorization?: string): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ headers: { authorization } }) }),
  } as unknown as ExecutionContext;
}

const guard = (env: Record<string, string | undefined>): EmergencyGuard =>
  new EmergencyGuard(env as never);

const valid = (): string =>
  signEmergencyToken({ secret: SECRET, issuedAtSeconds: NOW, ttlSeconds: 900 });

describe('EmergencyGuard', () => {
  it('refuses a request without a bearer token', () => {
    expect(() => guard({ EMERGENCY_TOKEN_SECRET: SECRET }).canActivate(context())).toThrow(
      UnauthorizedException,
    );
    expect(() => guard({ EMERGENCY_TOKEN_SECRET: SECRET }).canActivate(context('Bearer '))).toThrow(
      UnauthorizedException,
    );
  });

  it('refuses a malformed token and a normal access token', () => {
    const subject = guard({ EMERGENCY_TOKEN_SECRET: SECRET });
    const access = signAccessToken({
      secret: SECRET,
      userId: USER_ID,
      sessionId: SESSION_ID,
      issuedAtSeconds: NOW,
      ttlSeconds: 600,
    });

    expect(() => subject.canActivate(context('Bearer not-a-token'))).toThrow(UnauthorizedException);
    expect(() => subject.canActivate(context(`Bearer ${access}`))).toThrow(UnauthorizedException);
  });

  it('accepts a valid emergency token', () => {
    expect(
      guard({ EMERGENCY_TOKEN_SECRET: SECRET }).canActivate(context(`Bearer ${valid()}`)),
    ).toBe(true);
  });

  it('refuses everything when the feature is off', () => {
    expect(() => guard({}).canActivate(context(`Bearer ${valid()}`))).toThrow(
      UnauthorizedException,
    );
  });
});
