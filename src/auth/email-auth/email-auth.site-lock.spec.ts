import { ServiceUnavailableException } from '@nestjs/common';
import { EmailAuthService } from './email-auth.service';

const base = {
  email: 'ivan@example.com',
  password: 'correct',
  deviceKey: 'd1',
  proof: null,
  ip: '1.1.1.1',
  userAgent: 'ua',
};

const EMERGENCY_LOGIN = { token: 'emergency-token', expiresAt: '2030-01-01T00:00:00.000Z' };

/** The service with a site lock and a stubbed emergency login; the rest are minimal fakes. */
function build(options: { locked: boolean; emergency?: typeof EMERGENCY_LOGIN | null }) {
  const sessions = { findUserByEmail: jest.fn().mockResolvedValue(null) };
  const rateLimit = {
    consume: jest.fn().mockResolvedValue({ allowed: true, retryAfterSeconds: 0 }),
    peek: jest.fn().mockResolvedValue({ allowed: true, retryAfterSeconds: 0 }),
  };
  const securityAlerts = { failedLoginIp: jest.fn() };
  const password = { verify: jest.fn().mockResolvedValue(false), verifyDummy: jest.fn() };
  const emergency = { tryLogin: jest.fn().mockResolvedValue(options.emergency ?? null) };
  const siteLock = { isLocked: jest.fn().mockResolvedValue(options.locked) };
  const service = new EmailAuthService(
    { hashEmailDeviceKey: jest.fn() } as never,
    { consumeEmailProof: jest.fn() } as never,
    password as never,
    rateLimit as never,
    sessions as never,
    undefined,
    securityAlerts as never,
    emergency as never,
    siteLock as never,
  );

  return { service, sessions, rateLimit, securityAlerts, password, siteLock };
}

describe('signIn while the site is locked', () => {
  it('refuses a normal login with a generic 503', async () => {
    const x = build({ locked: true });

    const error = await x.service.signIn(base).catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as ServiceUnavailableException).getStatus()).toBe(503);
    expect((error as ServiceUnavailableException).getResponse()).toEqual({
      error: 'service_unavailable',
    });
  });

  it('stops before the account lookup, the password work and the failure counters', async () => {
    const x = build({ locked: true });

    await x.service.signIn(base).catch(() => undefined);

    // The two signin limits are abuse control and run first, exactly as before.
    expect(x.rateLimit.consume).toHaveBeenCalledTimes(2);
    // Nothing account-shaped was touched: no lookup, no counter, no alert.
    expect(x.sessions.findUserByEmail).not.toHaveBeenCalled();
    expect(x.rateLimit.peek).not.toHaveBeenCalled();
    expect(x.password.verify).not.toHaveBeenCalled();
    expect(x.password.verifyDummy).not.toHaveBeenCalled();
    expect(x.securityAlerts.failedLoginIp).not.toHaveBeenCalled();
  });

  it('still answers the emergency codes with a token', async () => {
    const x = build({ locked: true, emergency: EMERGENCY_LOGIN });

    await expect(x.service.signIn(base)).resolves.toEqual({
      emergencyToken: EMERGENCY_LOGIN.token,
      expiresAt: EMERGENCY_LOGIN.expiresAt,
    });
    // The codes are checked first, so a locked site does not even read the switch.
    expect(x.siteLock.isLocked).not.toHaveBeenCalled();
    expect(x.sessions.findUserByEmail).not.toHaveBeenCalled();
  });
});

describe('signIn while the site is open', () => {
  it('runs the normal flow unchanged', async () => {
    const x = build({ locked: false });

    await expect(x.service.signIn(base)).rejects.toMatchObject({ status: 401 });
    expect(x.siteLock.isLocked).toHaveBeenCalledTimes(1);
    expect(x.sessions.findUserByEmail).toHaveBeenCalledWith('ivan@example.com');
    expect(x.securityAlerts.failedLoginIp).toHaveBeenCalledTimes(1);
  });

  it('treats a checkout without the site-lock module as open', async () => {
    const x = build({ locked: false });
    const service = new EmailAuthService(
      { hashEmailDeviceKey: jest.fn() } as never,
      { consumeEmailProof: jest.fn() } as never,
      x.password as never,
      x.rateLimit as never,
      x.sessions as never,
    );

    await expect(service.signIn(base)).rejects.toMatchObject({ status: 401 });
  });
});
