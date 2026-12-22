import { BadRequestException } from '@nestjs/common';
import {
  parseCardCode,
  parseMembershipId,
  parseNationalIdBody,
  parsePeriodBody,
  parseRevokeBody,
} from './membership.dto';

const ID = '3f5c0d1e-2b4a-4c8d-9e7f-1a2b3c4d5e6f';

describe('membership wire gates', () => {
  describe('parseNationalIdBody', () => {
    it('accepts the number and nothing else in the body', () => {
      expect(parseNationalIdBody({ nationalId: ' 0012345678 ' })).toEqual({
        nationalId: '0012345678',
      });
    });

    it('refuses a stray key, a non-digit value and an empty body', () => {
      for (const body of [
        { nationalId: '0012345678', userId: ID },
        { nationalId: '0012-345' },
        { nationalId: '' },
        {},
        null,
        '0012345678',
      ]) {
        expect(() => parseNationalIdBody(body)).toThrow(BadRequestException);
      }
    });
  });

  describe('parsePeriodBody', () => {
    it('accepts a period and trims its title', () => {
      expect(
        parsePeriodBody({ title: '  لیگ برتر  ', startsOn: '2026-03-01', endsOn: '2026-09-30' }),
      ).toEqual({ title: 'لیگ برتر', startsOn: '2026-03-01', endsOn: '2026-09-30' });
    });

    it('accepts a one-day period', () => {
      expect(
        parsePeriodBody({ title: 'فینال', startsOn: '2026-05-05', endsOn: '2026-05-05' }),
      ).toEqual({ title: 'فینال', startsOn: '2026-05-05', endsOn: '2026-05-05' });
    });

    it('refuses an end before the start, a bad date and a one-letter title', () => {
      for (const body of [
        { title: 'لیگ', startsOn: '2026-09-30', endsOn: '2026-03-01' },
        { title: 'لیگ', startsOn: '2026-02-30', endsOn: '2026-03-01' },
        { title: 'لیگ', startsOn: '2026-03-01', endsOn: '2026-03-01T10:00:00Z' },
        { title: 'ل', startsOn: '2026-03-01', endsOn: '2026-04-01' },
        { title: 'لیگ', startsOn: '2026-03-01' },
        { title: 'لیگ', startsOn: '2026-03-01', endsOn: '2026-04-01', status: 'CLOSED' },
      ]) {
        expect(() => parsePeriodBody(body)).toThrow(BadRequestException);
      }
    });
  });

  describe('parseRevokeBody', () => {
    it('takes a reason', () => {
      expect(parseRevokeBody({ reason: ' کارت گم شده ' })).toEqual({ reason: 'کارت گم شده' });
    });

    it('refuses a missing or one-letter reason', () => {
      for (const body of [{}, { reason: 'x' }, { reason: '' }, { reason: 'a', id: ID }]) {
        expect(() => parseRevokeBody(body)).toThrow(BadRequestException);
      }
    });
  });

  describe('parseCardCode', () => {
    it('reads the code in the shape the card prints', () => {
      expect(parseCardCode('ABCD-2345-EFGH')).toBe('ABCD-2345-EFGH');
    });

    it('repairs a typed code: lower case, missing dashes, spaces', () => {
      expect(parseCardCode('abcd2345efgh')).toBe('ABCD-2345-EFGH');
      expect(parseCardCode(' ABCD 2345 EFGH ')).toBe('ABCD-2345-EFGH');
      expect(parseCardCode('ABCD-2345EFGH')).toBe('ABCD-2345-EFGH');
    });

    it('refuses a code with a letter the alphabet does not have', () => {
      // I, L, O and U are not part of the Crockford alphabet.
      for (const code of ['ABCD-2345-EFGI', 'ABCD-2345-EFGL', 'ABCD-2345-EFGO', 'ABCD-2345-EFGU']) {
        expect(parseCardCode(code)).toBeNull();
      }
    });

    it('refuses the wrong length and an empty value', () => {
      for (const code of ['', 'ABCD-2345', 'ABCD-2345-EFGHJ', '<script>']) {
        expect(parseCardCode(code)).toBeNull();
      }
    });
  });

  describe('parseMembershipId', () => {
    it('accepts a uuid and refuses anything else', () => {
      expect(parseMembershipId(ID)).toBe(ID);
      for (const value of ['1', 'not-a-uuid', `${ID};drop`]) {
        expect(() => parseMembershipId(value)).toThrow(BadRequestException);
      }
    });
  });
});
