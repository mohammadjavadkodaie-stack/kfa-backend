import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import type {
  PublicCompanyContactRow,
  PublicCompanyLogoRow,
  PublicCompanyRepository,
  PublicCompanyRow,
} from './public-company.repository';

/**
 * The only columns a public answer may carry. The select is explicit, so a
 * column added to `companies` later cannot leak through this surface by
 * accident; the staff-only legal identity is never read here at all.
 *
 * The channels come along under their own select and in their printed order; the
 * logo is read as its key only (`companyId`), never as its bytes, so a list page
 * never pulls megabytes over the wire.
 */
const PUBLIC_COMPANY_FIELDS = {
  slug: true,
  displayName: true,
  country: true,
  kind: true,
  description: true,
  websiteUrl: true,
  contacts: {
    select: { kind: true, label: true, value: true },
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  },
  logo: { select: { companyId: true } },
} satisfies Prisma.CompanySelect;

const PUBLIC_COMPANY_LOGO_FIELDS = {
  bytes: true,
  contentType: true,
  sha256: true,
  sizeBytes: true,
} as const;

type PublicCompanyModel = Prisma.CompanyGetPayload<{ select: typeof PUBLIC_COMPANY_FIELDS }>;

/** Rebuilds the row so the extra `logo` key never leaves the repository. */
function toRow(model: PublicCompanyModel): PublicCompanyRow {
  const contacts: PublicCompanyContactRow[] = model.contacts.map((contact) => ({
    kind: contact.kind,
    label: contact.label,
    value: contact.value,
  }));

  return {
    slug: model.slug,
    displayName: model.displayName,
    country: model.country,
    kind: model.kind,
    description: model.description,
    websiteUrl: model.websiteUrl,
    contacts,
    hasLogo: model.logo !== null,
  };
}

@Injectable()
export class PrismaPublicCompanyRepository implements PublicCompanyRepository {
  constructor(private readonly prisma: PrismaService) {}

  async listAlphabetical(
    limit: number,
    cursor: string | undefined,
    kind?: PublicCompanyRow['kind'],
  ): Promise<PublicCompanyRow[]> {
    // The unique slug is a total order, so the page boundary is stable between
    // two reads. The cursor is a keyset bound (`slug > cursor`), not Prisma's
    // `cursor` option: the range read keeps working when a row between the
    // cursor and the page is soft-deleted.
    const rows: PublicCompanyModel[] = await this.prisma.company.findMany({
      where: {
        deletedAt: null,
        ...(kind === undefined ? {} : { kind }),
        ...(cursor === undefined ? {} : { slug: { gt: cursor } }),
      },
      orderBy: { slug: 'asc' },
      take: limit + 1,
      select: PUBLIC_COMPANY_FIELDS,
    });

    return rows.map(toRow);
  }

  async findActiveBySlug(slug: string): Promise<PublicCompanyRow | null> {
    // findFirst, not findUnique: `deletedAt IS NULL` must be part of the
    // predicate, so a retired company is not found at all.
    const row: PublicCompanyModel | null = await this.prisma.company.findFirst({
      where: { slug, deletedAt: null },
      select: PUBLIC_COMPANY_FIELDS,
    });

    return row === null ? null : toRow(row);
  }

  async findLogoBySlug(slug: string): Promise<PublicCompanyLogoRow | null> {
    // The live-company check is part of the predicate, like every read here: a
    // retired company's logo stops being served at the same moment it is hidden.
    const row = await this.prisma.companyLogo.findFirst({
      where: { company: { slug, deletedAt: null } },
      select: PUBLIC_COMPANY_LOGO_FIELDS,
    });

    if (row === null) return null;

    // Prisma hands Bytes back as a Uint8Array; the route writes a Buffer.
    return {
      bytes: Buffer.from(row.bytes),
      contentType: row.contentType,
      sha256: row.sha256,
      sizeBytes: row.sizeBytes,
    };
  }
}
