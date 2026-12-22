import { Injectable } from '@nestjs/common';
import { DocumentCryptoService } from '../documents/document-crypto.service';
import { NATIONAL_ID_MAX_DIGITS } from './membership.constants';

/**
 * The national-id number on the card.
 *
 * The owner's rule: the number is printed in full on the card, but the only
 * input the API accepts is digits - no length, no prefix and no check digit,
 * because an athlete may hold a document from any country. What is stored is an
 * AES-256-GCM envelope under the profile's own AAD, so a copied ciphertext does
 * not decrypt under another profile.
 */

/** The digits of a national id, or `null` when the value is not only digits. */
export function parseNationalId(value: unknown): string | null {
  if (typeof value !== 'string') return null;

  const digits = value.trim();

  if (digits.length === 0 || digits.length > NATIONAL_ID_MAX_DIGITS) return null;
  if (!/^[0-9]+$/u.test(digits)) return null;

  return digits;
}

/**
 * The additional authenticated data of one profile's number. Binding the row id
 * means the envelope of one athlete cannot be moved to another athlete.
 */
export function nationalIdAad(athleteProfileId: string): string {
  return `kfa:membership:national-id:v1:${athleteProfileId}`;
}

/** The envelope as it sits in the columns of `athlete_profiles`. */
export interface NationalIdEnvelope {
  readonly ciphertext: Buffer;
  readonly wrappedDek: Buffer;
  readonly iv: Buffer;
  readonly authTag: Buffer;
  readonly keyId: string;
}

/**
 * Encrypts and decrypts that one value. It reuses the document crypto service,
 * so there is one implementation of the envelope in the codebase and one master
 * key to rotate.
 */
@Injectable()
export class NationalIdCipher {
  constructor(private readonly crypto: DocumentCryptoService) {}

  async encrypt(digits: string, athleteProfileId: string): Promise<NationalIdEnvelope> {
    const sealed = await this.crypto.encrypt(
      Buffer.from(digits, 'utf8'),
      nationalIdAad(athleteProfileId),
    );

    return {
      ciphertext: sealed.ciphertext,
      wrappedDek: sealed.wrappedDek,
      iv: sealed.iv,
      authTag: sealed.authTag,
      keyId: sealed.keyId,
    };
  }

  /**
   * Inverse of `encrypt`. A tampered or foreign envelope throws, and the caller
   * answers a generic failure instead of a partial number.
   */
  async decrypt(envelope: NationalIdEnvelope, athleteProfileId: string): Promise<string> {
    const plaintext = await this.crypto.decrypt(
      {
        ciphertext: envelope.ciphertext,
        iv: envelope.iv,
        authTag: envelope.authTag,
        wrappedDek: envelope.wrappedDek,
        keyId: envelope.keyId,
      },
      nationalIdAad(athleteProfileId),
    );

    return plaintext.toString('utf8');
  }
}
