import {
  Inject,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { Request } from 'express';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { readBearerToken } from '../guards/auth.guard';
import { verifyEmergencyToken } from './emergency-token';

/**
 * The only guard that accepts an emergency token, and the only thing that makes
 * one useful (Stage 12.4a).
 *
 * It refuses with the same generic 401 for a missing header, a malformed token,
 * a wrong signature, an expired token or a token of another family, so a caller
 * learns nothing beyond "not authenticated". It sets no principal: an emergency
 * token is not a session, so no downstream guard or role check can read it.
 */
@Injectable()
export class EmergencyGuard implements CanActivate {
  private readonly secret: string | undefined;

  constructor(@Inject(ENV) env: Pick<Env, 'EMERGENCY_TOKEN_SECRET'>) {
    // Captured once instead of per request; the env object is frozen.
    this.secret = env.EMERGENCY_TOKEN_SECRET;
  }

  canActivate(context: ExecutionContext): boolean {
    const secret = this.secret;

    // No secret means the feature is off: refuse rather than open the route.
    if (secret === undefined) throw new UnauthorizedException();

    const request = context.switchToHttp().getRequest<Request>();
    const token = readBearerToken(request.headers.authorization);

    if (token === null) throw new UnauthorizedException();

    const claims = verifyEmergencyToken({
      secret,
      token,
      nowSeconds: Math.floor(Date.now() / 1_000),
    });

    if (claims === null) throw new UnauthorizedException();

    return true;
  }
}
