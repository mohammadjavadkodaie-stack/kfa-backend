import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';
import type { CompanyLogoInput, NewCompanyContact } from './company.repository';
import { PrismaCompanyRepository } from './prisma-company.repository';

/**
 * The staff company table: the read carries the channels in their printed order
 * and the logo as its moment only, and every contacts or logo write goes through
 * one conditional bump of the live row - so a retired company can never gain a
 * channel or a picture. PostgreSQL is not involved; the generated arguments are
 * the assertion.
 */

const COMPANY_ID = '22222222-2222-4222-8222-222222222222';
const ACTOR_ID = '11111111-1111-4111-8111-111111111111';

const CONTACT = {
  id: '33333333-3333-4333-8333-333333333333',
  kind: 'INSTAGRAM',
  label: 'Ofis',
  value: '@acme',
  position: 0,
};

const MODEL_ROW = {
  id: COMPANY_ID,
  slug: 'acme-rockets',
  displayName: 'Acme Rockets',
  country: 'TR',
  kind: 'SPONSOR',
  description: null,
  websiteUrl: null,
  legalName: 'Acme Rockets A.Ş.',
  tradeRegistryNumber: null,
  mersisNumber: null,
  taxNumber: null,
  taxOffice: null,
  chamberName: null,
  chamberRegisteredAt: null,
  naceCode: null,
  address: null,
  contactEmail: null,
  createdById: ACTOR_ID,
  updatedById: ACTOR_ID,
  createdAt: new Date('2026-11-01T00:00:00.000Z'),
  updatedAt: new Date('2026-11-01T00:00:00.000Z'),
  deletedAt: null,
  contacts: [CONTACT],
  logo: { updatedAt: new Date('2026-11-02T00:00:00.000Z') },
};

const LOGO: CompanyLogoInput = {
  bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  contentType: 'image/jpeg',
  sizeBytes: 4,
  sha256: 'b'.repeat(64),
};

function createPrisma(options: { touched?: number; found?: unknown } = {}) {
  return {
    company: {
      findFirst: jest.fn(async () => options.found ?? MODEL_ROW),
      updateMany: jest.fn(async () => ({ count: options.touched ?? 1 })),
    },
    companyContact: {
      deleteMany: jest.fn(async () => ({ count: 1 })),
      createMany: jest.fn(async () => ({ count: 1 })),
    },
    companyLogo: {
      upsert: jest.fn(async () => ({})),
      deleteMany: jest.fn(async () => ({ count: 1 })),
    },
  };
}

function repositoryFor(prisma: ReturnType<typeof createPrisma>) {
  return new PrismaCompanyRepository(prisma as unknown as PrismaService);
}

/** The transaction client is the same fake as the injected service. */
function txOf(prisma: ReturnType<typeof createPrisma>): Prisma.TransactionClient {
  return prisma as unknown as Prisma.TransactionClient;
}

describe('PrismaCompanyRepository', () => {
  it('reads a live company with its channels in order and the logo as its moment', async () => {
    const prisma = createPrisma();
    const repository = repositoryFor(prisma);

    const row = await repository.findActiveById(COMPANY_ID);
    const args = (
      prisma.company.findFirst.mock.calls as unknown as { where: unknown; select: unknown }[][]
    )[0]?.[0];

    expect(args?.where).toEqual({ id: COMPANY_ID, deletedAt: null });
    expect(args?.select).toMatchObject({
      contacts: {
        select: { id: true, kind: true, label: true, value: true, position: true },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      },
      logo: { select: { updatedAt: true } },
    });
    expect(row?.contacts).toEqual([CONTACT]);
    expect(row?.logoUpdatedAt?.toISOString()).toBe('2026-11-02T00:00:00.000Z');
    // The two relation keys never leave the repository.
    expect(row).not.toHaveProperty('logo');
  });

  it('reports a company without a logo as `null`', async () => {
    const prisma = createPrisma({ found: { ...MODEL_ROW, logo: null } });

    await expect(repositoryFor(prisma).findActiveById(COMPANY_ID)).resolves.toMatchObject({
      logoUpdatedAt: null,
    });
  });

  it('replaces the channels: bumps the live row, then deletes and inserts', async () => {
    const prisma = createPrisma();
    const contacts: NewCompanyContact[] = [
      { kind: 'PHONE', label: null, value: '+90 532', position: 1 },
    ];

    await expect(
      repositoryFor(prisma).replaceContacts(COMPANY_ID, contacts, ACTOR_ID, txOf(prisma)),
    ).resolves.toBe(1);

    expect(prisma.company.updateMany).toHaveBeenCalledWith({
      where: { id: COMPANY_ID, deletedAt: null },
      data: { updatedById: ACTOR_ID },
    });
    expect(prisma.companyContact.deleteMany).toHaveBeenCalledWith({
      where: { companyId: COMPANY_ID },
    });
    expect(prisma.companyContact.createMany).toHaveBeenCalledWith({
      data: [{ companyId: COMPANY_ID, ...contacts[0] }],
    });
  });

  it('writes nothing when the company is missing or retired', async () => {
    const prisma = createPrisma({ touched: 0 });

    await expect(
      repositoryFor(prisma).replaceContacts(COMPANY_ID, [], ACTOR_ID, txOf(prisma)),
    ).resolves.toBe(0);
    await expect(
      repositoryFor(prisma).upsertLogo(COMPANY_ID, LOGO, ACTOR_ID, txOf(prisma)),
    ).resolves.toBe(0);
    await expect(
      repositoryFor(prisma).deleteLogo(COMPANY_ID, ACTOR_ID, txOf(prisma)),
    ).resolves.toBe(0);

    expect(prisma.companyContact.deleteMany).not.toHaveBeenCalled();
    expect(prisma.companyLogo.upsert).not.toHaveBeenCalled();
    expect(prisma.companyLogo.deleteMany).not.toHaveBeenCalled();
  });

  it('an empty channel list deletes the old rows and inserts nothing', async () => {
    const prisma = createPrisma();

    await repositoryFor(prisma).replaceContacts(COMPANY_ID, [], ACTOR_ID, txOf(prisma));

    expect(prisma.companyContact.deleteMany).toHaveBeenCalled();
    expect(prisma.companyContact.createMany).not.toHaveBeenCalled();
  });

  it('upserts the one logo of a company and drops it on clear', async () => {
    const prisma = createPrisma();
    const repository = repositoryFor(prisma);

    await repository.upsertLogo(COMPANY_ID, LOGO, ACTOR_ID, txOf(prisma));
    await repository.deleteLogo(COMPANY_ID, ACTOR_ID, txOf(prisma));

    const upsertArgs = (
      prisma.companyLogo.upsert.mock.calls as unknown as {
        where: unknown;
        create: unknown;
        update: unknown;
      }[][]
    )[0]?.[0];

    expect(upsertArgs?.where).toEqual({ companyId: COMPANY_ID });
    expect(upsertArgs?.create).toMatchObject({
      companyId: COMPANY_ID,
      contentType: 'image/jpeg',
      sizeBytes: 4,
      sha256: LOGO.sha256,
    });
    expect(upsertArgs?.update).toMatchObject({ contentType: 'image/jpeg' });
    expect(prisma.companyLogo.deleteMany).toHaveBeenCalledWith({
      where: { companyId: COMPANY_ID },
    });
  });
});
