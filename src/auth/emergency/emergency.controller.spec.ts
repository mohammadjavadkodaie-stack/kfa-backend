import { GUARDS_METADATA, HEADERS_METADATA } from '@nestjs/common/constants';
import type { PinoLogger } from 'nestjs-pino';
import type { SiteLockState } from '../../site-lock/site-lock.repository';
import { EmergencyController } from './emergency.controller';
import { EmergencyGuard } from './emergency.guard';

const LOCKED_AT = new Date('2026-01-02T03:04:05.000Z');

/** The controller with a stubbed site lock; the logger only records the one line. */
function build(state: SiteLockState) {
  const setLocked = jest.fn().mockResolvedValue(state);
  const info = jest.fn();
  const controller = new EmergencyController(
    { state: jest.fn().mockResolvedValue(state), setLocked } as never,
    { info } as unknown as PinoLogger,
  );

  return { controller, setLocked, info };
}

const headers = (handler: object): unknown => Reflect.getMetadata(HEADERS_METADATA, handler);

describe('EmergencyController', () => {
  it('keeps the whole surface behind EmergencyGuard', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, EmergencyController)).toEqual([EmergencyGuard]);
  });

  it('still answers the ping with nothing else', () => {
    expect(build({ locked: false, lockedAt: null }).controller.ping()).toEqual({ ok: true });
  });

  it('reports the current lock and when it was set', async () => {
    const { controller } = build({ locked: true, lockedAt: LOCKED_AT });

    await expect(controller.site()).resolves.toEqual({
      locked: true,
      lockedAt: LOCKED_AT.toISOString(),
    });
  });

  it('reports a switch that has never been set as null, not a date', async () => {
    const { controller } = build({ locked: false, lockedAt: null });

    await expect(controller.site()).resolves.toEqual({ locked: false, lockedAt: null });
  });

  it('locks the site and answers the new state', async () => {
    const { controller, setLocked, info } = build({ locked: true, lockedAt: LOCKED_AT });

    await expect(controller.lock()).resolves.toEqual({
      locked: true,
      lockedAt: LOCKED_AT.toISOString(),
    });
    expect(setLocked).toHaveBeenCalledWith(true);
    // One line, the new value only: no token, no code, no address.
    expect(info).toHaveBeenCalledTimes(1);
    expect(info).toHaveBeenCalledWith({ locked: true }, 'emergency_site_lock_changed');
  });

  it('unlocks the site and answers the new state', async () => {
    const { controller, setLocked, info } = build({ locked: false, lockedAt: LOCKED_AT });

    await expect(controller.unlock()).resolves.toEqual({
      locked: false,
      lockedAt: LOCKED_AT.toISOString(),
    });
    expect(setLocked).toHaveBeenCalledWith(false);
    expect(info).toHaveBeenCalledWith({ locked: false }, 'emergency_site_lock_changed');
  });

  it('never lets a cache keep an emergency answer', () => {
    const prototype = EmergencyController.prototype;

    for (const handler of [prototype.ping, prototype.site, prototype.lock, prototype.unlock]) {
      expect(headers(handler)).toEqual([{ name: 'Cache-Control', value: 'no-store' }]);
    }
  });
});
