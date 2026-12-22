/**
 * The owner alert channel: the one place that tells every owner about a
 * sensitive action somebody else performed.
 *
 * It replaced the two-person approval queue, which asked a second person to
 * approve a change before it happened. Nothing waits for an approval any more:
 * the action runs for the caller who proved a fresh second factor, and the other
 * owner is told afterwards. The list below is therefore the closed set of
 * things worth telling, not a list of things that need permission.
 */

/** Closed vocabulary: adding an action here is a reviewed change, not data. */
export type OwnerAction =
  | 'admin_granted'
  | 'admin_revoked'
  | 'totp_reset'
  | 'billing_price_changed'
  | 'owner_signed_in'
  /** A seat was provisioned, rotated, disabled or re-enabled by the operator. */
  | 'owner_seat_changed'
  /** One owner locked or unlocked the whole site. */
  | 'site_lock_changed';

export const OWNER_ACTIONS: readonly OwnerAction[] = Object.freeze([
  'admin_granted',
  'admin_revoked',
  'totp_reset',
  'billing_price_changed',
  'owner_signed_in',
  'owner_seat_changed',
  'site_lock_changed',
]);

export interface OwnerAlertInput {
  /** Who performed the action; that account is never notified about itself. */
  readonly actorId: string;
  /** Request id only: it links the notice to its audit row, and carries no data. */
  readonly requestId: string;
}

/**
 * Best effort by contract, exactly like the audit notifier it grew out of: a
 * delivery problem is logged and never fails the action that already happened
 * and was already written to the audit chain.
 */
export interface OwnerAlerts {
  alert(action: OwnerAction, input: OwnerAlertInput): Promise<void>;
}

export const OWNER_ALERTS = Symbol('OWNER_ALERTS');
