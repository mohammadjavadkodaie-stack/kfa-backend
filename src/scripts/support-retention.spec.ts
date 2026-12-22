import {
  parseRetentionArgs,
  retentionCutoff,
  SUPPORT_RETENTION_BATCH,
  SUPPORT_RETENTION_MONTHS,
} from './support-retention';

describe('support retention', () => {
  it('walks back twelve calendar months', () => {
    const cutoff = retentionCutoff(new Date(Date.UTC(2026, 2, 3, 12, 0, 0)));

    expect(cutoff.toISOString()).toBe('2025-03-03T12:00:00.000Z');
    expect(SUPPORT_RETENTION_MONTHS).toBe(12);
  });

  it('clamps 29 February to the last day of a non-leap February', () => {
    const cutoff = retentionCutoff(new Date(Date.UTC(2028, 1, 29, 0, 0, 0)));

    expect(cutoff.toISOString()).toBe('2027-02-28T00:00:00.000Z');
  });

  it('keeps the day of the month across a year boundary', () => {
    const cutoff = retentionCutoff(new Date(Date.UTC(2026, 0, 31, 8, 30, 0)));

    expect(cutoff.toISOString()).toBe('2025-01-31T08:30:00.000Z');
  });

  it('reads no flag as a dry run of forty batches', () => {
    expect(parseRetentionArgs([])).toEqual({ dryRun: false, limit: SUPPORT_RETENTION_BATCH });
    expect(parseRetentionArgs(['--dry-run'])).toEqual({
      dryRun: true,
      limit: SUPPORT_RETENTION_BATCH,
    });
    expect(parseRetentionArgs(['--limit=10'])).toEqual({ dryRun: false, limit: 10 });
  });

  it('refuses an unknown flag or an out-of-range batch', () => {
    for (const argv of [['--force'], ['--limit=0'], ['--limit=501'], ['--limit=x'], ['all']]) {
      expect(parseRetentionArgs(argv)).toEqual({ error: expect.any(String) as unknown as string });
    }
  });
});
