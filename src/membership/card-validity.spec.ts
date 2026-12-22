import { cardValidity, isValidCard, utcDay } from './card-validity';

const PERIOD = { periodStatus: 'OPEN' as const, startsOn: '2026-03-01', endsOn: '2026-09-30' };
const ACTIVE = { ...PERIOD, cardStatus: 'ACTIVE' as const };

describe('card validity', () => {
  it('is valid on the first day, in the middle and on the last day', () => {
    for (const today of ['2026-03-01', '2026-06-15', '2026-09-30']) {
      expect(cardValidity(ACTIVE, today)).toBe('VALID');
      expect(isValidCard(cardValidity(ACTIVE, today))).toBe(true);
    }
  });

  it('has not started one day before the period and is over one day after', () => {
    expect(cardValidity(ACTIVE, '2026-02-28')).toBe('NOT_STARTED');
    expect(cardValidity(ACTIVE, '2026-10-01')).toBe('EXPIRED');
  });

  it('reports a revoked card whatever the calendar says', () => {
    const revoked = { ...ACTIVE, cardStatus: 'REVOKED' as const };

    // The revocation outranks the dates: a revoked card is never "expired".
    for (const today of ['2026-01-01', '2026-06-15', '2027-01-01']) {
      expect(cardValidity(revoked, today)).toBe('REVOKED');
      expect(isValidCard(cardValidity(revoked, today))).toBe(false);
    }
  });

  it('reports a closed period even for an active card inside the dates', () => {
    const closed = { ...ACTIVE, periodStatus: 'CLOSED' as const };

    expect(cardValidity(closed, '2026-06-15')).toBe('PERIOD_CLOSED');
    expect(isValidCard(cardValidity(closed, '2026-06-15'))).toBe(false);
  });

  it('runs a one-day competition for exactly one day', () => {
    const oneDay = {
      cardStatus: 'ACTIVE' as const,
      periodStatus: 'OPEN' as const,
      startsOn: '2026-05-05',
      endsOn: '2026-05-05',
    };

    expect(cardValidity(oneDay, '2026-05-04')).toBe('NOT_STARTED');
    expect(cardValidity(oneDay, '2026-05-05')).toBe('VALID');
    expect(cardValidity(oneDay, '2026-05-06')).toBe('EXPIRED');
  });

  it('reads today on the UTC calendar, so a time zone cannot move a card', () => {
    expect(utcDay(new Date('2026-03-01T00:00:00.000Z'))).toBe('2026-03-01');
    expect(utcDay(new Date('2026-02-28T23:59:59.999Z'))).toBe('2026-02-28');
  });
});
