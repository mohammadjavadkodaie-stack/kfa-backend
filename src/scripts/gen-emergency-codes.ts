/**
 * Emergency owner code generator (Stage 12.4a).
 *
 * Prints two long random codes and their SHA-256 digests exactly once:
 *
 * - code A (40 characters plus `@emergency.invalid`) is typed into the email
 *   field of the ordinary sign-in form, so every character is legal in an email
 *   local part;
 * - code B (48 characters) is typed into the password field.
 *
 * Only the two digests belong in the environment. The codes are never written to
 * a file, never sent anywhere and never logged; if they are lost, run this again
 * and replace the digests - and the codes on paper.
 *
 * ```sh
 * pnpm build && pnpm emergency:gen
 * ```
 */
import { randomInt } from 'node:crypto';
import { sha256Hex } from '../auth/emergency/emergency-codes';

/** Letters, digits and the three punctuation marks an email local part allows. */
export const EMERGENCY_CODE_A_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._-';

/** Password-field alphabet: letters, digits and ten symbols a keyboard can type. */
export const EMERGENCY_CODE_B_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!#$%^*-_=+';

/** Random characters before the fixed domain of code A. */
export const EMERGENCY_CODE_A_LOCAL_LENGTH = 40;

/** Length of code B. */
export const EMERGENCY_CODE_B_LENGTH = 48;

/** The suffix that makes code A pass the email shape check of the sign-in form. */
export const EMERGENCY_CODE_A_DOMAIN = '@emergency.invalid';

export interface EmergencyCodeMaterial {
  readonly codeA: string;
  readonly codeB: string;
  readonly hashA: string;
  readonly hashB: string;
}

/**
 * Uniformly random string over `alphabet`.
 *
 * Bytes at or above the largest multiple of the alphabet size are discarded and
 * drawn again (rejection sampling): a plain modulo would make the first
 * characters of the alphabet more likely than the rest. `draw` is injectable so
 * the tests can pin the alphabet and the rejection path.
 */
export function randomString(
  alphabet: string,
  length: number,
  draw: () => number = () => randomInt(0, 256),
): string {
  const limit = 256 - (256 % alphabet.length);
  let output = '';

  while (output.length < length) {
    const value = draw();

    if (value >= limit) continue;

    output += alphabet.charAt(value % alphabet.length);
  }

  return output;
}

/** Builds both codes and their digests; nothing here touches the filesystem. */
export function buildEmergencyCodes(draw?: () => number): EmergencyCodeMaterial {
  const codeA =
    randomString(EMERGENCY_CODE_A_ALPHABET, EMERGENCY_CODE_A_LOCAL_LENGTH, draw) +
    EMERGENCY_CODE_A_DOMAIN;
  const codeB = randomString(EMERGENCY_CODE_B_ALPHABET, EMERGENCY_CODE_B_LENGTH, draw);

  return { codeA, codeB, hashA: sha256Hex(codeA), hashB: sha256Hex(codeB) };
}

function main(): void {
  const material = buildEmergencyCodes();
  const lines = [
    'KFA emergency owner codes - one-time output, nothing was written to disk.',
    '',
    'Write both codes down on paper now and keep them away from the server. Only',
    'the two digests belong in the environment (see docs/DEPLOY.md).',
    '',
    `code A (type into the email field)    : ${material.codeA}`,
    `code B (type into the password field) : ${material.codeB}`,
    '',
    `EMERGENCY_CODE_A_SHA256=${material.hashA}`,
    `EMERGENCY_CODE_B_SHA256=${material.hashB}`,
  ];

  process.stdout.write(`${lines.join('\n')}\n`);
}

if (require.main === module) {
  main();
}
