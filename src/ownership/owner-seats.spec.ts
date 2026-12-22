import { otherSeat, ownerSeatOf, parseOwnerSeat, seatIsFree } from './owner-seats';

describe('owner seats', () => {
  it('maps a row to its seat and treats every other role as no seat', () => {
    expect(ownerSeatOf({ role: 'OWNER', isEmergencyOwner: false })).toBe('primary');
    expect(ownerSeatOf({ role: 'OWNER', isEmergencyOwner: true })).toBe('emergency');
    expect(ownerSeatOf({ role: 'ADMIN', isEmergencyOwner: true })).toBeNull();
    expect(ownerSeatOf({ role: 'USER', isEmergencyOwner: false })).toBeNull();
  });

  it('names the other seat', () => {
    expect(otherSeat('primary')).toBe('emergency');
    expect(otherSeat('emergency')).toBe('primary');
  });

  it('refuses a seat it does not know instead of guessing', () => {
    expect(parseOwnerSeat('primary')).toBe('primary');
    expect(parseOwnerSeat('emergency')).toBe('emergency');
    expect(parseOwnerSeat('second')).toBeNull();
    expect(parseOwnerSeat(undefined)).toBeNull();
  });

  it('reports a seat as taken once it is held', () => {
    expect(seatIsFree([], 'primary')).toBe(true);
    expect(seatIsFree(['primary'], 'primary')).toBe(false);
    expect(seatIsFree(['primary'], 'emergency')).toBe(true);
  });
});
