import { memberProblems } from './import-members';
import { KFA_MEMBERS } from './member-data.fixtures';
import { MEMBER_PHOTOS } from './member-photos.fixtures';

/**
 * The member fixture and the guard, without a database: the import itself is
 * covered by the e2e boot and by running the script; what must never regress is
 * that every member row is well-formed and every portrait travels with it.
 */

describe('member fixture', () => {
  it('carries the five board members, each with its own portrait', () => {
    expect(KFA_MEMBERS).toHaveLength(5);
    expect(new Set(KFA_MEMBERS.map((member) => member.fullName)).size).toBe(5);
    expect(new Set(KFA_MEMBERS.map((member) => member.position)).size).toBe(5);

    for (const member of KFA_MEMBERS) {
      expect(memberProblems(member)).toEqual([]);
      expect(MEMBER_PHOTOS[member.photoKey]).toBeDefined();
      // A real JPEG: the base64 starts with the magic bytes FF D8 FF.
      expect(Buffer.from(MEMBER_PHOTOS[member.photoKey] ?? '', 'base64').subarray(0, 3)).toEqual(
        Buffer.from([0xff, 0xd8, 0xff]),
      );
    }
  });

  it('seats the president first and gives only him a biography in every language', () => {
    const president = KFA_MEMBERS.find((member) => member.position === 1);

    expect(president?.fullName).toBe('Nurettin Kaan Uçar');
    expect(president?.roleFa).toBe('رئیس');
    expect(president?.bioFa).not.toBeNull();
    expect(president?.bioEn).not.toBeNull();
    expect(president?.bioTr).toContain('16 yıldır ringlerin içindeyim');
    expect(president?.bioAr).not.toBeNull();

    for (const member of KFA_MEMBERS.filter((item) => item.position !== 1)) {
      expect([member.bioFa, member.bioEn, member.bioTr, member.bioAr]).toEqual([
        null,
        null,
        null,
        null,
      ]);
    }
  });

  it('names the members the owner sent, with the Turkish letters they carry', () => {
    expect(KFA_MEMBERS.map((member) => member.fullName)).toEqual([
      'Nurettin Kaan Uçar',
      'Milat Rostami',
      'Yüksel Altılar',
      'Emrah Tanrıverdi',
      'Yiğitcan Dağılgan',
    ]);
  });
});

describe('member guard', () => {
  const [first] = KFA_MEMBERS;

  if (first === undefined) throw new Error('fixture missing');

  it('refuses a member without a name, a role or a sane order', () => {
    expect(memberProblems({ ...first, fullName: '  ' })).toContain('full name');
    expect(memberProblems({ ...first, roleFa: '' })).toContain('role fa');
    expect(memberProblems({ ...first, roleEn: 'x'.repeat(121) })).toContain('role en');
    expect(memberProblems({ ...first, position: -1 })).toContain('position');
  });

  it('refuses markup, control characters and an oversized biography', () => {
    expect(memberProblems({ ...first, fullName: '<b>name</b>' })).toContain('full name');
    expect(memberProblems({ ...first, roleTr: 'line\nbreak' })).toContain('role tr');
    expect(memberProblems({ ...first, bioAr: 'bell\u0007here' })).toContain('bio ar');
    expect(memberProblems({ ...first, bioFa: 'x'.repeat(4_001) })).toContain('bio fa');
  });
});
