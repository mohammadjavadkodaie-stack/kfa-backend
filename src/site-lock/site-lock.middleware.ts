import type { NextFunction, Request, Response } from 'express';
import type { SiteLockService } from './site-lock.service';

/** How long a refused client is told to wait before trying again. */
export const SITE_LOCK_RETRY_AFTER_SECONDS = 300;

/** The only body a refused request ever gets: no reason, no detail, no id. */
export const SITE_LOCKED_RESPONSE = { error: 'service_unavailable' } as const;

/** Exact paths that stay reachable while locked: liveness, and liveness only. */
const EXEMPT_EXACT_PATHS = new Set(['/health']);

/** The break-glass surface stays reachable; `EmergencyGuard` is still the gate. */
const EXEMPT_PATH_PREFIXES = ['/emergency'];

/** The one ordinary route that must stay reachable so the owner can get in. */
const EXEMPT_SIGNIN_PATH = '/auth/signin';
const EXEMPT_SIGNIN_METHOD = 'POST';

/** `/health/` and `/health` are the same route. */
function normalizePath(path: string): string {
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
}

/**
 * Routes the lock never touches.
 *
 * Decided before the store is consulted, so liveness and the break-glass
 * surface cost nothing at all while the lock is on - not even a cached read.
 */
function isExempt(request: Request): boolean {
  const path = normalizePath(request.path);

  if (request.method === EXEMPT_SIGNIN_METHOD && path === EXEMPT_SIGNIN_PATH) return true;
  if (EXEMPT_EXACT_PATHS.has(path)) return true;

  return EXEMPT_PATH_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

/**
 * The global site lock (Stage 12.4b).
 *
 * Registered in `configureApp` in front of every body parser and every guard, so
 * while the site is locked a request is refused before its body is read and
 * before its token is verified. Nothing about the request is echoed back: the
 * answer is always the same generic 503, `no-store`, with a `Retry-After` so a
 * well-behaved client backs off instead of hammering the surface.
 *
 * Running unlocked costs one cached read per request and nothing else.
 */
export function createSiteLockMiddleware(service: SiteLockService) {
  return async function siteLockMiddleware(
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> {
    if (isExempt(request)) {
      next();
      return;
    }

    if (!(await service.isLocked())) {
      next();
      return;
    }

    response.setHeader('Retry-After', String(SITE_LOCK_RETRY_AFTER_SECONDS));
    response.setHeader('Cache-Control', 'no-store');
    response.status(503).json(SITE_LOCKED_RESPONSE);
  };
}
