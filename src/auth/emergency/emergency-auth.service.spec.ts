import { sha256Hex } from './emergency-codes';
import { EmergencyAuthService } from './emergency-auth.service';
import { verifyEmergencyToken } from './emergency-token';

const CODE_A = 'emergency-code-a-0123456789@emergency.invalid';
const CODE_B = 'emergency-code-b-0123456789!#$%^*-_=+';
const SECRET = 'unit-test-emergency-token-secret-0123456789';

/** All three settings: the only shape in which the feature can be on. */
const ENABLED = {
  EMERGENCY_CODE_A_SHA256: sha256Hex(CODE_A),
  EMERGENCY_CODE_B_SHA256: sha256Hex(CODE_B),
  EMERGENCY_TOKEN_SECRET: SECRET,
};

const service = (env: Record<string, string | undefined> = ENABLED): EmergencyAuthService =>
  new EmergencyAuthService(env as never);

describe('EmergencyAuthService.tryLogin', () => {
  it('mints a verifiable token for both correct codes', async () => {
    const result = await service().tryLogin(CODE_A, CODE_B);

    expect(result).not.toBeNull();

    const claims = verifyEmergencyToken({ secret: SECRET, token: result?.token, nowSeconds: 0 });

    expect(claims?.typ).toBe('emergency');
    expect(result?.expiresAt).toBe(new Date((claims?.exp ?? 0) * 1_000).toISOString());
  });

  it('answers null for one wrong code', async () => {
    await expect(service().tryLogin(`${CODE_A}x`, CODE_B)).resolves.toBeNull();
    await expect(service().tryLogin(CODE_A, 'short')).resolves.toBeNull();
  });

  it('is off when none of the three settings is present', async () => {
    await expect(service({}).tryLogin(CODE_A, CODE_B)).resolves.toBeNull();
  });

  it('is off when only part of the settings is present', async () => {
    await expect(
      service({ EMERGENCY_CODE_A_SHA256: ENABLED.EMERGENCY_CODE_A_SHA256 }).tryLogin(
        CODE_A,
        CODE_B,
      ),
    ).resolves.toBeNull();
    await expect(
      service({ EMERGENCY_TOKEN_SECRET: SECRET }).tryLogin(CODE_A, CODE_B),
    ).resolves.toBeNull();
  });

  it('hands back a token and an expiry and nothing else', async () => {
    const result = await service().tryLogin(CODE_A, CODE_B);

    expect(Object.keys(result ?? {}).sort()).toEqual(['expiresAt', 'token']);
  });
});
