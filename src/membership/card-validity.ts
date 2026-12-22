/**
 * When a card counts as valid.
 *
 * One rule, in one place, because the panel, the member's page and the public
 * verification page all have to say the same thing:
 *
 *   valid = the card is ACTIVE, its competition period is OPEN, and today is
 *           between the first and the last day of that period.
 *
 * Dates travel as `YYYY-MM-DD` strings (the shape PostgreSQL returns for a
 * `DATE` column, and the shape the card prints), so they compare as text and no
 * time zone can move a card across midnight.
 */

export const CARD_VALIDITY = [
  'VALID',
  'NOT_STARTED',
  'EXPIRED',
  'REVOKED',
  'PERIOD_CLOSED',
] as const;

export type CardValidity = (typeof CARD_VALIDITY)[number];

export interface CardValidityInput {
  /** The card's own status. A revocation outranks everything else. */
  readonly cardStatus: 'ACTIVE' | 'REVOKED';
  /** A closed period invalidates every card issued for it at once. */
  readonly periodStatus: 'OPEN' | 'CLOSED';
  readonly startsOn: string;
  readonly endsOn: string;
}

/** `today` is the day the caller is asking about, `YYYY-MM-DD`. */
export function cardValidity(input: CardValidityInput, today: string): CardValidity {
  if (input.cardStatus === 'REVOKED') return 'REVOKED';
  if (input.periodStatus === 'CLOSED') return 'PERIOD_CLOSED';
  if (today < input.startsOn) return 'NOT_STARTED';
  if (today > input.endsOn) return 'EXPIRED';

  return 'VALID';
}

/** Only `VALID` lets a card through at a gate. */
export function isValidCard(validity: CardValidity): boolean {
  return validity === 'VALID';
}

/**
 * Today in UTC as `YYYY-MM-DD`. The API is the clock for every reader, so a
 * card does not flip one day early for a visitor in another time zone.
 */
export function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}
