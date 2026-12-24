/**
 * Persistence boundary for the public company card.
 *
 * Separate from `CompanyRepository` on purpose: a row here can only carry the
 * six public columns, so the legal identity of a company has no public reader at
 * all. The `deletedAt IS NULL` predicate belongs to every query in this port,
 * which is how a soft-deleted company disappears from the list and becomes an
 * ordinary 404 on the single read.
 */

import type { CompanyKind } from '@prisma/client';
import type { CompanyContactKindValue } from './company-contacts';

/** DI token so the Prisma implementation can be swapped in tests. */
export const PUBLIC_COMPANY_REPOSITORY = Symbol('PUBLIC_COMPANY_REPOSITORY');

/** One public company card: the visible face and nothing else. */
export interface PublicCompanyRow {
  readonly slug: string;
  readonly displayName: string;
  readonly country: string;
  readonly kind: CompanyKind;
  readonly description: string | null;
  readonly websiteUrl: string | null;
  /** The public channels of the company, in the order they are printed. */
  readonly contacts: readonly PublicCompanyContactRow[];
  /** Whether a logo picture is stored, so the card knows its URL is real. */
  readonly hasLogo: boolean;
}

/** One public channel: the kind, the optional whose-channel line and the value. */
export interface PublicCompanyContactRow {
  readonly kind: CompanyContactKindValue;
  readonly label: string | null;
  readonly value: string;
}

/** The bytes of one company logo, as the image route serves them. */
export interface PublicCompanyLogoRow {
  readonly bytes: Buffer;
  readonly contentType: string;
  readonly sha256: string;
  readonly sizeBytes: number;
}

export interface PublicCompanyRepository {
  /**
   * One page of live companies ordered by slug, at most `limit + 1` rows: the
   * extra row is how the service knows a page follows without a second query.
   * The cursor is the previous page's last slug and is applied as `slug > cursor`.
   */
  listAlphabetical(
    limit: number,
    cursor: string | undefined,
    kind?: CompanyKind,
  ): Promise<PublicCompanyRow[]>;

  /**
   * One live company by slug. Missing and soft-deleted are both `null`; the
   * service turns either into the same generic 404.
   */
  findActiveBySlug(slug: string): Promise<PublicCompanyRow | null>;

  /**
   * The logo of one live company. A missing picture, a missing company and a
   * retired company are all `null`; the route turns that into one generic 404.
   */
  findLogoBySlug(slug: string): Promise<PublicCompanyLogoRow | null>;
}
