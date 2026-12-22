import { EmailAuthController } from './email-auth.controller';
import { EmailAuthService } from './email-auth.service';

const base = {
  email: 'ivan@example.com',
  password: 'correct',
  deviceKey: 'd1',
  proof: null,
  ip: '1.1.1.1',
  userAgent: 'ua',
};

/** What the service hands back, and what the controller turns it into. */
const EMERGENCY_LOGIN = { token: 'emergency-token', expiresAt: '2030-01-01T00:00:00.000Z' };
const EMERGENCY_BODY = {
  emergencyToken: EMERGENCY_LOGIN.token,
  expiresAt: EMERGENCY_LOGIN.expiresAt,
};

/** The service with a stubbed emergency login; every other dependency is a minimal fake. */
function build(emergencyResult: typeof EMERGENCY_LOGIN | null) {
  const sessions = { findUserByEmail: jest.fn().mockResolvedValue(null) };
  const rateLimit = {
    consume: jest.fn().mockResolvedValue({ allowed: true, retryAfterSeconds: 0 }),
    peek: jest.fn().mockResolvedValue({ allowed: true, retryAfterSeconds: 0 }),
  };
  const securityAlerts = { failedLoginIp: jest.fn() };
  const password = { verify: jest.fn().mockResolvedValue(false), verifyDummy: jest.fn() };
  const emergency = { tryLogin: jest.fn().mockResolvedValue(emergencyResult) };
  const service = new EmailAuthService(
    { hashEmailDeviceKey: jest.fn() } as never,
    { consumeEmailProof: jest.fn() } as never,
    password as never,
    rateLimit as never,
    sessions as never,
    undefined,
    securityAlerts as never,
    emergency as never,
  );

  return { service, sessions, rateLimit, securityAlerts, password, emergency };
}

describe('signIn with the emergency codes', () => {
  it('answers the emergency token and never looks at an account', async () => {
    const x = build(EMERGENCY_LOGIN);

    await expect(x.service.signIn(base)).resolves.toEqual(EMERGENCY_BODY);
    expect(x.emergency.tryLogin).toHaveBeenCalledWith(base.email, base.password);
    expect(x.sessions.findUserByEmail).not.toHaveBeenCalled();
    expect(x.password.verify).not.toHaveBeenCalled();
    expect(x.password.verifyDummy).not.toHaveBeenCalled();
  });

  it('moves no failed-login counter and fires no alert', async () => {
    const x = build(EMERGENCY_LOGIN);

    await x.service.signIn(base);

    // Only the two signin limits ran; the failure counters were never touched.
    expect(x.rateLimit.consume).toHaveBeenCalledTimes(2);
    expect(x.rateLimit.peek).not.toHaveBeenCalled();
    expect(x.securityAlerts.failedLoginIp).not.toHaveBeenCalled();
  });

  it('keeps the signin rate limits in front of the codes', async () => {
    const x = build(EMERGENCY_LOGIN);
    x.rateLimit.consume.mockResolvedValue({ allowed: false, retryAfterSeconds: 30 });

    await expect(x.service.signIn(base)).rejects.toMatchObject({ status: 429 });
    expect(x.emergency.tryLogin).not.toHaveBeenCalled();
  });

  it('runs the normal flow unchanged when the codes do not match', async () => {
    const x = build(null);

    await expect(x.service.signIn(base)).rejects.toMatchObject({ status: 401 });
    expect(x.sessions.findUserByEmail).toHaveBeenCalledWith('ivan@example.com');
    expect(x.securityAlerts.failedLoginIp).toHaveBeenCalledTimes(1);
  });
});

describe('the sign-in controller', () => {
  function controllerWith(signIn: jest.Mock) {
    const response = { setHeader: jest.fn(), cookie: jest.fn() };
    const controller = new EmailAuthController(
      {} as never,
      { signIn } as never,
      {} as never,
      {} as never,
      { TRUST_CF_COUNTRY_HEADER: false } as never,
    );
    const request = { headers: {}, ip: '1.1.1.1', socket: {} };

    return { controller, response, request };
  }

  it('answers an emergency result with the token, no cookie and no-store', async () => {
    const { controller, response, request } = controllerWith(
      jest.fn().mockResolvedValue(EMERGENCY_BODY),
    );

    await expect(
      controller.signIn(
        { email: 'a@b.example', password: 'x' },
        request as never,
        response as never,
      ),
    ).resolves.toEqual(EMERGENCY_BODY);
    expect(response.cookie).not.toHaveBeenCalled();
    expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
  });

  it('answers a normal login with the session body and the refresh cookie', async () => {
    const { controller, response, request } = controllerWith(
      jest.fn().mockResolvedValue({
        outcome: 'issued',
        credentials: {
          accessToken: 'access',
          tokenType: 'Bearer',
          expiresIn: 600,
          refreshToken: 'refresh',
          refreshMaxAgeSeconds: 1_209_600,
        },
      }),
    );

    await expect(
      controller.signIn(
        { email: 'a@b.example', password: 'x' },
        request as never,
        response as never,
      ),
    ).resolves.toEqual({ accessToken: 'access', tokenType: 'Bearer', expiresIn: 600 });
    expect(response.cookie).toHaveBeenCalledTimes(1);
    expect(response.setHeader).not.toHaveBeenCalled();
  });
});
