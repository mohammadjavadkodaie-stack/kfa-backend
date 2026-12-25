import { NotFoundException } from '@nestjs/common';
import type { KfaMemberPhotoRow, KfaMemberRow, MemberRepository } from './member.repository';
import { PublicMembersService } from './public-members.service';

/**
 * The public member read: the reader's language wins, a missing column falls
 * back to Persian, only the resolved text leaves the API, and a malformed id is
 * the same 404 as a missing member.
 */

const ROW: KfaMemberRow = {
  id: '66666666-6666-4666-8666-666666666666',
  fullName: 'Nurettin Kaan Uçar',
  position: 1,
  roleFa: 'رئیس',
  roleEn: 'President',
  roleTr: null,
  roleAr: null,
  bioFa: 'متن فارسی.',
  bioEn: 'English bio.',
  bioTr: null,
  bioAr: null,
  createdById: '11111111-1111-4111-8111-111111111111',
  updatedById: '11111111-1111-4111-8111-111111111111',
  createdAt: new Date('2026-12-25T10:00:00.000Z'),
  updatedAt: new Date('2026-12-25T10:00:00.000Z'),
  photoUpdatedAt: null,
};

function fakeRepository(rows: KfaMemberRow[], photo: KfaMemberPhotoRow | null = null) {
  return {
    list: jest.fn(async (limit: number) => rows.slice(0, limit)),
    findById: jest.fn(async (id: string) => rows.find((row) => row.id === id) ?? null),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    upsertPhoto: jest.fn(),
    deletePhoto: jest.fn(),
    findPhotoById: jest.fn(async () => photo),
  } as unknown as MemberRepository;
}

describe('PublicMembersService', () => {
  it('serves the Persian role and nothing staff-only', async () => {
    const service = new PublicMembersService(fakeRepository([ROW]));

    const page = await service.list({ locale: 'fa' });

    expect(page).toEqual({
      items: [
        {
          id: ROW.id,
          fullName: ROW.fullName,
          role: ROW.roleFa,
          bio: ROW.bioFa,
          photoUrl: null,
        },
      ],
    });
    expect(page.items[0]).not.toHaveProperty('createdById');
    expect(page.items[0]).not.toHaveProperty('roleEn');
  });

  it('falls back to Persian field by field when a language is half filled', async () => {
    const service = new PublicMembersService(fakeRepository([ROW]));

    const english = await service.read(ROW.id, 'en');

    expect(english.role).toBe('President');
    expect(english.bio).toBe('English bio.');

    const turkish = await service.read(ROW.id, 'tr');

    // Turkish has nothing: role and bio come from Persian.
    expect(turkish.role).toBe(ROW.roleFa);
    expect(turkish.bio).toBe(ROW.bioFa);
  });

  it('serves a member without a biography with a null bio', async () => {
    const bare: KfaMemberRow = { ...ROW, bioFa: null, bioEn: null };
    const service = new PublicMembersService(fakeRepository([bare]));

    const member = await service.read(bare.id, 'fa');

    expect(member.bio).toBeNull();
  });

  it('adds a versioned portrait path only when the member has a portrait', async () => {
    const withPhoto: KfaMemberRow = {
      ...ROW,
      photoUpdatedAt: new Date('2026-12-25T11:00:00.000Z'),
    };
    const service = new PublicMembersService(fakeRepository([withPhoto]));

    const member = await service.read(withPhoto.id, 'fa');
    const version = Math.floor(new Date('2026-12-25T11:00:00.000Z').getTime() / 1_000);

    expect(member.photoUrl).toBe(`/public/members/${withPhoto.id}/photo?v=${version}`);
  });

  it('answers 404 for a malformed id and for a missing member alike', async () => {
    const service = new PublicMembersService(fakeRepository([ROW]));

    await expect(service.read('not-a-uuid', 'fa')).rejects.toThrow(NotFoundException);
    await expect(service.read('88888888-8888-4888-8888-888888888888', 'fa')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('serves the portrait bytes only for an existing member', async () => {
    const photo: KfaMemberPhotoRow = {
      bytes: Buffer.from([1, 2, 3]),
      contentType: 'image/jpeg',
      sizeBytes: 3,
      sha256: 'a'.repeat(64),
      updatedAt: new Date('2026-12-25T11:00:00.000Z'),
    };
    const service = new PublicMembersService(fakeRepository([ROW], photo));

    await expect(service.photo(ROW.id)).resolves.toEqual(photo);
    await expect(service.photo('../../etc/passwd')).resolves.toBeNull();
  });
});
