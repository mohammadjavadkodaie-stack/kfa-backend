/**
 * The public contact channels of a company (stage 25).
 *
 * A channel's `value` is what the card prints - a handle, an address, a number -
 * and the frontend turns it into a link. The patterns below are the contract: a
 * value that does not match its kind would print a link that leads nowhere, so
 * the import and the staff DTOs refuse it instead of storing it.
 */
export const COMPANY_CONTACT_KINDS = [
  'INSTAGRAM',
  'TELEGRAM',
  'EMAIL',
  'WHATSAPP',
  'PHONE',
  'FACEBOOK',
  'LINKEDIN',
] as const;
export type CompanyContactKindValue = (typeof COMPANY_CONTACT_KINDS)[number];

export const MAX_CONTACT_VALUE_LENGTH = 300;
export const MAX_CONTACT_LABEL_LENGTH = 120;
/** One company prints at most this many channels; a card is not a directory. */
export const MAX_COMPANY_CONTACTS = 20;

/** One row as the public read sends it. */
export interface CompanyContactView {
  readonly kind: CompanyContactKindValue;
  /** Optional line that says whose channel it is, e.g. "President: Salvatore Tiso". */
  readonly label: string | null;
  readonly value: string;
}

/**
 * What a value may look like, per kind. Each pattern is anchored on purpose: a
 * `javascript:` or a full URL never passes as a handle.
 */
export const COMPANY_CONTACT_VALUE_PATTERNS: Record<CompanyContactKindValue, RegExp> = {
  INSTAGRAM: /^@?[A-Za-z0-9._]{1,30}$/,
  TELEGRAM: /^@?[A-Za-z0-9_]{3,32}$/,
  EMAIL: /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]+\.[A-Za-z]{2,63}$/,
  WHATSAPP: /^\+?[0-9]{1,3}[0-9 ]{6,20}$/,
  PHONE: /^\+?[0-9][0-9() -]{6,24}$/,
  FACEBOOK: /^[A-Za-z0-9._-]{1,100}$/,
  LINKEDIN: /^(in|company|school)\/[A-Za-z0-9._%-]{1,100}$/,
};

export function isValidContactValue(kind: CompanyContactKindValue, value: string): boolean {
  return (
    value.length <= MAX_CONTACT_VALUE_LENGTH &&
    COMPANY_CONTACT_VALUE_PATTERNS[kind].test(value.trim())
  );
}
