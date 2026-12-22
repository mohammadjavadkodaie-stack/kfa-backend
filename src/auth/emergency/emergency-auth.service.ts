import { Inject, Injectable } from '@nestjs/common';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { verifyCodes } from './emergency-codes';
import { EMERGENCY_TOKEN_TTL_SECONDS, signEmergencyToken } from './emergency-token';

/** What a successful emergency sign-in hands back. Never a session, never a cookie. */
export interface EmergencyLogin {
  readonly token: string;
  readonly expiresAt: string;
}

/**
 * Break-glass login for the owner (Stage 12.4a).
 *
 * It only decides whether the two typed codes match the configured hashes and,
 * if they do, mints a short-lived emergency token. There is no account lookup,
 * no session and no device: the whole point is to still get in when the normal
 * sign-in path cannot be used.
 */
@Injectable()
export class EmergencyAuthService {
  private readonly hashA: string | undefined;
  private readonly hashB: string | undefined;
  private readonly secret: string | undefined;

  constructor(
    @Inject(ENV)
    env: Pick<
      Env,
      'EMERGENCY_CODE_A_SHA256' | 'EMERGENCY_CODE_B_SHA256' | 'EMERGENCY_TOKEN_SECRET'
    >,
  ) {
    this.hashA = env.EMERGENCY_CODE_A_SHA256;
    this.hashB = env.EMERGENCY_CODE_B_SHA256;
    this.secret = env.EMERGENCY_TOKEN_SECRET;
  }

  /**
   * Returns a token and its expiry when both codes match, otherwise null.
   *
   * With none of the three settings present the feature is off and this returns
   * null without hashing anything, so a deployment that never configured it
   * behaves exactly as before the feature existed. It never throws, never
   * writes anything and never reports why it refused.
   */
  async tryLogin(emailField: string, passwordField: string): Promise<EmergencyLogin | null> {
    const { hashA, hashB, secret } = this;

    if (hashA === undefined || hashB === undefined || secret === undefined) return null;

    if (!verifyCodes(emailField, passwordField, hashA, hashB)) return null;

    const nowSeconds = Math.floor(Date.now() / 1_000);

    return {
      token: signEmergencyToken({
        secret,
        issuedAtSeconds: nowSeconds,
        ttlSeconds: EMERGENCY_TOKEN_TTL_SECONDS,
      }),
      expiresAt: new Date((nowSeconds + EMERGENCY_TOKEN_TTL_SECONDS) * 1_000).toISOString(),
    };
  }
}
