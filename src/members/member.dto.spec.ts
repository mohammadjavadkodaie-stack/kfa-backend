import { BadRequestException } from '@nestjs/common';
import {
  isMemberId,
  MEMBER_LANGUAGES,
  memberCreateSchema,
  memberUpdateSchema,
  parseMemberCreate,
  parseMemberUpdate,
  parsePublicMemberQuery,
} from './member.dto';

/**
 * The wire gate of the member routes: the Persian role is required, the other
 * three languages are optional, a biography may hold line breaks, and every
 * schema is a strict object.
 */

const VALID = {
  fullName: 'Nurettin Kaan Uçar',
  position: 1,
  roleFa: 'رئیس',
};

describe('member DTO', () => {
  it('covers all four languages', () => {
    expect(MEMBER_LANGUAGES).toEqual(['fa', 'en', 'tr', 'ar']);
  });

  describe('create', () => {
    it('accepts the Persian role and leaves the other columns null', () => {
      expect(parseMemberCreate(VALID)).toEqual({
        fullName: VALID.fullName,
        position: 1,
        roleFa: VALID.roleFa,
        roleEn: null,
        roleTr: null,
        roleAr: null,
        bioFa: null,
        bioEn: null,
        bioTr: null,
        bioAr: null,
      });
    });

    it('defaults the order to zero and accepts a four-language member with a bio', () => {
      const parsed = parseMemberCreate({
        fullName: '  Milat Rostami  ',
        roleFa: 'نایب‌رئیس',
        roleEn: 'Vice President',
        roleTr: 'Başkan Yardımcısı',
        roleAr: 'نائب الرئيس',
        bioTr: 'Birinci paragraf.\nİkinci paragraf.',
      });

      expect(parsed.fullName).toBe('Milat Rostami');
      expect(parsed.position).toBe(0);
      expect(parsed.roleEn).toBe('Vice President');
      expect(parsed.bioTr).toContain('\n');
      expect(parsed.bioFa).toBeNull();
    });

    it('requires the name and the Persian role and refuses markup or control characters', () => {
      expect(() => parseMemberCreate({ ...VALID, fullName: undefined })).toThrow(
        BadRequestException,
      );
      expect(() => parseMemberCreate({ ...VALID, fullName: '   ' })).toThrow(BadRequestException);
      expect(() => parseMemberCreate({ ...VALID, roleFa: undefined })).toThrow(BadRequestException);
      expect(() => parseMemberCreate({ ...VALID, roleFa: '<b>x</b>' })).toThrow(
        BadRequestException,
      );
      expect(() => parseMemberCreate({ ...VALID, roleEn: 'line\nbreak' })).toThrow(
        BadRequestException,
      );
      expect(() => parseMemberCreate({ ...VALID, bioFa: 'bad\u0007bell' })).toThrow(
        BadRequestException,
      );
      expect(() => parseMemberCreate({ ...VALID, position: -1 })).toThrow(BadRequestException);
    });

    it('refuses an undeclared key', () => {
      expect(memberCreateSchema.safeParse({ ...VALID, slug: 'x' }).success).toBe(false);
    });
  });

  describe('update', () => {
    it('accepts a single changed column and keeps the rest out of the patch', () => {
      expect(parseMemberUpdate({ position: 3 })).toEqual({ position: 3 });
      expect(parseMemberUpdate({ bioEn: 'A short bio.' })).toEqual({ bioEn: 'A short bio.' });
    });

    it('refuses an empty patch and an undeclared key', () => {
      expect(() => parseMemberUpdate({})).toThrow(BadRequestException);
      expect(memberUpdateSchema.safeParse({ roleIt: 'x' }).success).toBe(false);
    });
  });

  describe('public query', () => {
    it('defaults to Persian and refuses an unknown language or key', () => {
      expect(parsePublicMemberQuery({})).toEqual({ locale: 'fa' });
      expect(parsePublicMemberQuery({ locale: 'tr' })).toEqual({ locale: 'tr' });
      expect(() => parsePublicMemberQuery({ locale: 'de' })).toThrow(BadRequestException);
      expect(() => parsePublicMemberQuery({ locale: 'fa', limit: '5' })).toThrow(
        BadRequestException,
      );
    });
  });

  it('takes only a uuid as a member id', () => {
    expect(isMemberId('66666666-6666-4666-8666-666666666666')).toBe(true);
    expect(isMemberId('nurettin-kaan-ucar')).toBe(false);
    expect(isMemberId('../../etc/passwd')).toBe(false);
  });
});
