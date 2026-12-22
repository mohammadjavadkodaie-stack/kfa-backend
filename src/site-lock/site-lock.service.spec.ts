import type { PinoLogger } from 'nestjs-pino';
import { SiteLockService } from './site-lock.service';
import type { SiteLockRepository, SiteLockState } from './site-lock.repository';

/** In-memory stand-in for the one-row store: no Prisma, no database, no clock. */
class FakeSiteLockRepository implements SiteLockRepository {
  state: SiteLockState = { locked: false, lockedAt: null };
  reads = 0;
  writes: boolean[] = [];
  failReads = false;

  read(): Promise<SiteLockState | null> {
    this.reads += 1;
    if (this.failReads) return Promise.reject(new Error('store is down'));
    return Promise.resolve(this.state);
  }

  setLocked(locked: boolean): Promise<SiteLockState> {
    this.writes.push(locked);
    this.state = { locked, lockedAt: new Date('2026-01-01T00:00:00.000Z') };
    return Promise.resolve(this.state);
  }
}

function build() {
  const repository = new FakeSiteLockRepository();
  const warn = jest.fn();
  let nowMs = 1_000;
  const service = new SiteLockService(repository, () => nowMs, { warn } as unknown as PinoLogger);

  return { repository, warn, service, advance: (ms: number) => (nowMs += ms) };
}

describe('SiteLockService cache', () => {
  it('reads the store once and serves the 2 second window from memory', async () => {
    const x = build();

    await expect(x.service.isLocked()).resolves.toBe(false);
    // Set behind the service's back: the cache is what answers for 2 seconds.
    x.repository.state = { locked: true, lockedAt: null };
    await expect(x.service.isLocked()).resolves.toBe(false);
    expect(x.repository.reads).toBe(1);

    x.advance(2_000);
    await expect(x.service.isLocked()).resolves.toBe(true);
    expect(x.repository.reads).toBe(2);
  });

  it('keeps the last known value and warns once when a read fails', async () => {
    const x = build();
    x.repository.state = { locked: true, lockedAt: new Date('2026-01-01T00:00:00.000Z') };

    await expect(x.service.isLocked()).resolves.toBe(true);

    x.advance(2_000);
    x.repository.failReads = true;
    // A store outage never flips the switch: locked stays locked.
    await expect(x.service.isLocked()).resolves.toBe(true);
    // One redacted line per failed attempt, and it carries no detail at all.
    expect(x.warn).toHaveBeenCalledTimes(1);
    expect(x.warn).toHaveBeenCalledWith({}, 'site_lock_read_failed');

    await expect(x.service.isLocked()).resolves.toBe(true);
    expect(x.repository.reads).toBe(2);
    expect(x.warn).toHaveBeenCalledTimes(1);
  });

  it('starts unlocked when the row is not there yet', async () => {
    const x = build();
    x.repository.read = () => Promise.resolve(null);

    await expect(x.service.isLocked()).resolves.toBe(false);
  });

  it('writes and refreshes the cache at once, so the next read is fresh', async () => {
    const x = build();

    await expect(x.service.state()).resolves.toEqual({ locked: false, lockedAt: null });
    const state = await x.service.setLocked(true);

    expect(state.locked).toBe(true);
    expect(x.repository.writes).toEqual([true]);
    // No second store read: the write already set the cache.
    await expect(x.service.isLocked()).resolves.toBe(true);
    expect(x.repository.reads).toBe(1);
  });

  it('is idempotent: setting the value it already has still returns the state', async () => {
    const x = build();

    const first = await x.service.setLocked(true);
    const second = await x.service.setLocked(true);

    expect(second).toEqual(first);
    expect(x.repository.writes).toEqual([true, true]);
    await expect(x.service.isLocked()).resolves.toBe(true);
  });
});
