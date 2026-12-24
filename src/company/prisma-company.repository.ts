import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import type {
  CompanyContactRow,
  CompanyLogoInput,
  CompanyPatch,
  CompanyRepository,
  CompanyRow,
  NewCompany,
  NewCompanyContact,
} from './company.repository';

const COMPANY_FIELDS = {
  id: true,
  slug: true,
  displayName: true,
  country: true,
  kind: true,
  description: true,
  websiteUrl: true,
  legalName: true,
  tradeRegistryNumber: true,
  mersisNumber: true,
  taxNumber: true,
  taxOffice: true,
  chamberName: true,
  chamberRegisteredAt: true,
  naceCode: true,
  address: true,
  contactEmail: true,
  createdById: true,
  updatedById: true,
  createdAt: true,
  updatedAt: true,
  deletedAt: true,
  contacts: {
    select: { id: true, kind: true, label: true, value: true, position: true },
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  },
  logo: { select: { updatedAt: true } },
} satisfies Prisma.CompanySelect;

type CompanyModel = Prisma.CompanyGetPayload<{ select: typeof COMPANY_FIELDS }>;

/** Rebuilds the row so the two relation keys never leave the repository. */
function toRow(model: CompanyModel): CompanyRow {
  const contacts: CompanyContactRow[] = model.contacts.map((contact) => ({
    id: contact.id,
    kind: contact.kind,
    label: contact.label,
    value: contact.value,
    position: contact.position,
  }));

  return {
    id: model.id,
    slug: model.slug,
    displayName: model.displayName,
    country: model.country,
    kind: model.kind,
    description: model.description,
    websiteUrl: model.websiteUrl,
    legalName: model.legalName,
    tradeRegistryNumber: model.tradeRegistryNumber,
    mersisNumber: model.mersisNumber,
    taxNumber: model.taxNumber,
    taxOffice: model.taxOffice,
    chamberName: model.chamberName,
    chamberRegisteredAt: model.chamberRegisteredAt,
    naceCode: model.naceCode,
    address: model.address,
    contactEmail: model.contactEmail,
    createdById: model.createdById,
    updatedById: model.updatedById,
    createdAt: model.createdAt,
    updatedAt: model.updatedAt,
    deletedAt: model.deletedAt,
    contacts,
    logoUpdatedAt: model.logo === null ? null : model.logo.updatedAt,
  };
}

/**
 * The `companies` table.
 *
 * Every write is a conditional UPDATE with `deletedAt: null` in the predicate,
 * so a soft-deleted row is invisible to a correction and a repeated delete
 * changes nothing: `count` is the gate the service turns into the generic 404.
 */
@Injectable()
export class PrismaCompanyRepository implements CompanyRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(input: NewCompany, tx: Prisma.TransactionClient): Promise<CompanyRow> {
    const row: CompanyModel = await tx.company.create({
      data: input,
      select: COMPANY_FIELDS,
    });

    return toRow(row);
  }

  async update(
    companyId: string,
    patch: CompanyPatch,
    tx: Prisma.TransactionClient,
  ): Promise<number> {
    const result = await tx.company.updateMany({
      where: { id: companyId, deletedAt: null },
      data: patch,
    });

    return result.count;
  }

  async softDelete(
    companyId: string,
    updatedById: string,
    deletedAt: Date,
    tx: Prisma.TransactionClient,
  ): Promise<number> {
    const result = await tx.company.updateMany({
      where: { id: companyId, deletedAt: null },
      data: { deletedAt, updatedById },
    });

    return result.count;
  }

  async findActiveById(
    companyId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<CompanyRow | null> {
    const client: Prisma.TransactionClient = tx ?? this.prisma;
    const row: CompanyModel | null = await client.company.findFirst({
      where: { id: companyId, deletedAt: null },
      select: COMPANY_FIELDS,
    });

    return row === null ? null : toRow(row);
  }

  async listActive(limit: number, cursor: string | undefined): Promise<CompanyRow[]> {
    // A total order (arrival, then the unique id) makes the answer stable between
    // two reads; the cursor page resumes at exactly the row it was handed.
    const rows: CompanyModel[] = await this.prisma.company.findMany({
      where: { deletedAt: null },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(cursor === undefined ? {} : { cursor: { id: cursor }, skip: 1 }),
      select: COMPANY_FIELDS,
    });

    return rows.map(toRow);
  }

  async replaceContacts(
    companyId: string,
    contacts: readonly NewCompanyContact[],
    updatedById: string,
    tx: Prisma.TransactionClient,
  ): Promise<number> {
    const changed = await this.touch(companyId, updatedById, tx);

    if (changed === 0) return 0;

    await tx.companyContact.deleteMany({ where: { companyId } });

    if (contacts.length > 0) {
      await tx.companyContact.createMany({
        data: contacts.map((contact) => ({ companyId, ...contact })),
      });
    }

    return 1;
  }

  async upsertLogo(
    companyId: string,
    logo: CompanyLogoInput,
    updatedById: string,
    tx: Prisma.TransactionClient,
  ): Promise<number> {
    const changed = await this.touch(companyId, updatedById, tx);

    if (changed === 0) return 0;

    // A fresh `Uint8Array` is what the generated client types take for a Bytes
    // column; the service hands in a Buffer.
    const picture = {
      bytes: Uint8Array.from(logo.bytes),
      contentType: logo.contentType,
      sizeBytes: logo.sizeBytes,
      sha256: logo.sha256,
    };

    await tx.companyLogo.upsert({
      where: { companyId },
      create: { companyId, ...picture },
      update: picture,
    });

    return 1;
  }

  async deleteLogo(
    companyId: string,
    updatedById: string,
    tx: Prisma.TransactionClient,
  ): Promise<number> {
    const changed = await this.touch(companyId, updatedById, tx);

    if (changed === 0) return 0;

    const removed = await tx.companyLogo.deleteMany({ where: { companyId } });

    return removed.count;
  }

  /**
   * One conditional UPDATE that stamps who touched the profile and, through
   * `@updatedAt`, when: `0` means the company is missing or retired, which is
   * the gate the service turns into the generic 404. The contacts and the logo
   * hang off this row, so the bump is what makes the list print the new moment.
   */
  private async touch(
    companyId: string,
    updatedById: string,
    tx: Prisma.TransactionClient,
  ): Promise<number> {
    const result = await tx.company.updateMany({
      where: { id: companyId, deletedAt: null },
      data: { updatedById },
    });

    return result.count;
  }
}
