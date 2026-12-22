import type { NextFunction, Request, Response } from 'express';
import { SITE_LOCK_RETRY_AFTER_SECONDS, createSiteLockMiddleware } from './site-lock.middleware';

function createResponse() {
  const setHeader = jest.fn();
  const json = jest.fn();
  const status = jest.fn(() => ({ json }));

  return { response: { setHeader, status } as unknown as Response, setHeader, status, json };
}

function createRequest(method: string, path: string): Request {
  return { method, path } as unknown as Request;
}

/** Only `isLocked` is ever used by the middleware. */
function createService(locked: boolean) {
  const isLocked = jest.fn().mockResolvedValue(locked);
  return { service: { isLocked } as never, isLocked };
}

describe('site lock middleware while locked', () => {
  it('refuses an ordinary route with a generic 503 and the backoff headers', async () => {
    const { service, isLocked } = createService(true);
    const { response, setHeader, status, json } = createResponse();
    const next = jest.fn() as unknown as NextFunction;

    await createSiteLockMiddleware(service)(
      createRequest('GET', '/athlete/profile'),
      response,
      next,
    );

    expect(isLocked).toHaveBeenCalledTimes(1);
    expect(status).toHaveBeenCalledWith(503);
    expect(json).toHaveBeenCalledWith({ error: 'service_unavailable' });
    expect(setHeader).toHaveBeenCalledWith('Retry-After', String(SITE_LOCK_RETRY_AFTER_SECONDS));
    expect(setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(next).not.toHaveBeenCalled();
  });

  it.each([
    ['GET', '/health'],
    ['GET', '/health/'],
    ['GET', '/emergency'],
    ['GET', '/emergency/ping'],
    ['GET', '/emergency/site'],
    ['POST', '/emergency/site/unlock'],
    ['POST', '/auth/signin'],
  ])('lets %s %s through without even reading the store', async (method, path) => {
    const { service, isLocked } = createService(true);
    const { response, status } = createResponse();
    const next = jest.fn() as unknown as NextFunction;

    await createSiteLockMiddleware(service)(createRequest(method, path), response, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(status).not.toHaveBeenCalled();
    expect(isLocked).not.toHaveBeenCalled();
  });

  it('still blocks the sign-in route on any other method', async () => {
    const { service } = createService(true);
    const { response, status } = createResponse();
    const next = jest.fn() as unknown as NextFunction;

    await createSiteLockMiddleware(service)(createRequest('GET', '/auth/signin'), response, next);

    expect(status).toHaveBeenCalledWith(503);
    expect(next).not.toHaveBeenCalled();
  });
});

describe('site lock middleware while unlocked', () => {
  it('passes every request on, including the routes it would refuse', async () => {
    const { service, isLocked } = createService(false);
    const { response, status } = createResponse();
    const next = jest.fn() as unknown as NextFunction;

    await createSiteLockMiddleware(service)(
      createRequest('DELETE', '/athlete/documents/x'),
      response,
      next,
    );

    expect(next).toHaveBeenCalledTimes(1);
    expect(status).not.toHaveBeenCalled();
    // One cached read is the whole cost of an unlocked request.
    expect(isLocked).toHaveBeenCalledTimes(1);
  });
});
