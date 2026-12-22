import { randomBytes } from 'node:crypto';
import { DocumentCryptoService } from '../documents/document-crypto.service';
import type { KeyWrapper, WrappedDataKey } from '../documents/key-wrapper';
import { NATIONAL_ID_MAX_DIGITS } from './membership.constants';
import { NationalIdCipher, nationalIdAad, parseNationalId } from './national-id';

/**
 * A local stand-in for the KMS seam: it wraps a data key by XOR-ing it with one
 * fixed byte, which is enough to prove the envelope round trip and nothing else.
 */
class XorKeyWrapper implements KeyWrapper {
  async wrap(dek: Buffer): Promise<WrappedDataKey> {
    return { keyId: 'test-v1', wrapped: Buffer.from(dek.map((byte) => byte ^ 0x5a)) };
  }

  async unwrap(keyId: string, wrapped: Buffer): Promise<Buffer> {
    if (keyId !== 'test-v1') throw new Error('unknown key');

    return Buffer.from(wrapped.map((byte) => byte ^ 0x5a));
  }
}

const PROFILE_ID = '3f5c0d1e-2b4a-4c8d-9e7f-1a2b3c4d5e6f';
const OTHER_PROFILE_ID = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

describe('national id', () => {
  describe('parseNationalId', () => {
    it('accepts digits only, whatever the length', () => {
      expect(parseNationalId('0012345678')).toBe('0012345678');
      expect(parseNationalId('  12345 ')).toBe('12345');
      // No length rule and no prefix rule: an athlete may hold any document.
      expect(parseNationalId('9')).toBe('9');
      expect(parseNationalId('1'.repeat(NATIONAL_ID_MAX_DIGITS))).toBe(
        '1'.repeat(NATIONAL_ID_MAX_DIGITS),
      );
    });

    it('refuses anything that is not only digits', () => {
      for (const value of [
        '',
        '   ',
        '0012345678a',
        '0012-345-678',
        '00 12',
        '١٢٣٤',
        '1'.repeat(NATIONAL_ID_MAX_DIGITS + 1),
      ]) {
        expect(parseNationalId(value)).toBeNull();
      }
    });

    it('refuses a value that is not a string at all', () => {
      for (const value of [null, undefined, 12, {}, [], true]) {
        expect(parseNationalId(value)).toBeNull();
      }
    });
  });

  describe('NationalIdCipher', () => {
    const cipher = new NationalIdCipher(new DocumentCryptoService(new XorKeyWrapper()));

    it('round-trips the number', async () => {
      const envelope = await cipher.encrypt('0012345678', PROFILE_ID);
      const readable = await cipher.decrypt(envelope, PROFILE_ID);

      expect(readable).toBe('0012345678');
    });

    it('never stores the digits', async () => {
      const envelope = await cipher.encrypt('0012345678', PROFILE_ID);

      expect(envelope.ciphertext.toString('utf8')).not.toContain('0012345678');
      expect(envelope.iv).toHaveLength(12);
      expect(envelope.authTag).toHaveLength(16);
      expect(envelope.wrappedDek.length).toBeGreaterThan(0);
    });

    it('binds the envelope to one profile', async () => {
      const envelope = await cipher.encrypt('0012345678', PROFILE_ID);

      // The row id is the AAD: a copied envelope does not open on another athlete.
      await expect(cipher.decrypt(envelope, OTHER_PROFILE_ID)).rejects.toThrow(
        'document unreadable',
      );
    });

    it('refuses a tampered ciphertext', async () => {
      const envelope = await cipher.encrypt('0012345678', PROFILE_ID);
      const tampered = { ...envelope, ciphertext: Buffer.from('0000000000', 'utf8') };

      await expect(cipher.decrypt(tampered, PROFILE_ID)).rejects.toThrow('document unreadable');
    });

    it('uses a fresh data key and IV per call', async () => {
      const first = await cipher.encrypt('0012345678', PROFILE_ID);
      const second = await cipher.encrypt('0012345678', PROFILE_ID);

      expect(second.ciphertext.equals(first.ciphertext)).toBe(false);
      expect(second.iv.equals(first.iv)).toBe(false);
      expect(second.wrappedDek.equals(first.wrappedDek)).toBe(false);
    });

    it('names the profile id in the AAD, so two accounts never share one', () => {
      expect(nationalIdAad(PROFILE_ID)).toContain(PROFILE_ID);
      expect(nationalIdAad(PROFILE_ID)).not.toBe(nationalIdAad(OTHER_PROFILE_ID));
      expect(nationalIdAad(PROFILE_ID)).toContain('v1');
    });

    it('survives a random envelope it did not create', async () => {
      const garbage = {
        ciphertext: randomBytes(16),
        wrappedDek: randomBytes(45),
        iv: randomBytes(12),
        authTag: randomBytes(16),
        keyId: 'test-v1',
      };

      await expect(cipher.decrypt(garbage, PROFILE_ID)).rejects.toThrow('document unreadable');
    });
  });
});
