/**
 * The two owner seats.
 *
 * The site is run by two people with identical powers: the primary owner and the
 * emergency owner (the second seat, kept for the day the first one is
 * unreachable). The seat is a column, not a role: both hold `OWNER` and every
 * policy rule treats them the same. What the seat decides is only *which row*
 * may exist - the database allows one row per seat and never a third.
 */

export const OWNER_SEATS = ['primary', 'emergency'] as const;

export type OwnerSeat = (typeof OWNER_SEATS)[number];

/** The low-level fact a row carries; a row without `role = OWNER` has no seat. */
export interface SeatFacts {
  readonly role: string;
  readonly isEmergencyOwner: boolean;
}

/** `null` for an account that is not an owner at all. */
export function ownerSeatOf(facts: SeatFacts): OwnerSeat | null {
  if (facts.role !== 'OWNER') return null;

  return facts.isEmergencyOwner ? 'emergency' : 'primary';
}

/** The other seat, for "tell the other owner" flows. `null` when there is none. */
export function otherSeat(seat: OwnerSeat): OwnerSeat {
  return seat === 'primary' ? 'emergency' : 'primary';
}

/** Parses a CLI argument; anything else is refused instead of guessed. */
export function parseOwnerSeat(value: string | undefined): OwnerSeat | null {
  return OWNER_SEATS.find((seat) => seat === value) ?? null;
}

/**
 * The seat a provisioning run must write. A seat that is already held is
 * refused, so a repeated run can never move or duplicate an owner.
 */
export function seatIsFree(seats: readonly OwnerSeat[], seat: OwnerSeat): boolean {
  return !seats.includes(seat);
}
