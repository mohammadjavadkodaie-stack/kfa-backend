import type { Prisma } from '@prisma/client';

/**
 * Persistence boundary for the KFA board members (stage 30).
 *
 * A row carries the name, the display order, the role in four languages and the
 * optional biography, plus the moment the optional portrait last changed. The
 * list is ordered by `position` (smaller first), then creation, with the unique
 * id as the final tie-breaker.
 */

/** DI token so the Prisma implementation can be swapped in tests. */
export const MEMBER_REPOSITORY = Symbol('MEMBER_REPOSITORY');

/** The columns of one member the staff side may see. */
export interface KfaMemberRow {
  readonly id: string;
  readonly fullName: string;
  readonly position: number;
  readonly roleFa: string;
  readonly roleEn: string | null;
  readonly roleTr: string | null;
  readonly roleAr: string | null;
  readonly bioFa: string | null;
  readonly bioEn: string | null;
  readonly bioTr: string | null;
  readonly bioAr: string | null;
  readonly createdById: string;
  readonly updatedById: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  /** When the portrait was last replaced; `null` when the member has none. */
  readonly photoUpdatedAt: Date | null;
}

/** What a creation needs; the two staff columns come from the verified token. */
export interface NewKfaMember {
  readonly fullName: string;
  readonly position: number;
  readonly roleFa: string;
  readonly roleEn: string | null;
  readonly roleTr: string | null;
  readonly roleAr: string | null;
  readonly bioFa: string | null;
  readonly bioEn: string | null;
  readonly bioTr: string | null;
  readonly bioAr: string | null;
  readonly createdById: string;
  readonly updatedById: string;
}

/** Only the correctable fields; the member keeps its id. */
export type KfaMemberPatch = Partial<NewKfaMember> & { readonly updatedById: string };

/** The bytes of one portrait, as the picture route serves them. */
export interface KfaMemberPhotoRow {
  readonly bytes: Buffer;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly updatedAt: Date;
}

/** What one portrait write stores. */
export interface KfaMemberPhotoInput {
  readonly bytes: Buffer;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
}

export interface MemberRepository {
  /** The printed order: `position` first, at most `limit` rows. */
  list(limit: number): Promise<KfaMemberRow[]>;

  /** One member by id; `null` when it does not exist. */
  findById(memberId: string, tx?: Prisma.TransactionClient): Promise<KfaMemberRow | null>;

  create(input: NewKfaMember, tx: Prisma.TransactionClient): Promise<KfaMemberRow>;

  /** One UPDATE of one row; the number of rows changed. */
  update(memberId: string, patch: KfaMemberPatch, tx: Prisma.TransactionClient): Promise<number>;

  /** One DELETE of one row; the number of rows removed. */
  delete(memberId: string, tx: Prisma.TransactionClient): Promise<number>;

  /** Replaces the one portrait of a member; `0` means the member is missing. */
  upsertPhoto(
    memberId: string,
    photo: KfaMemberPhotoInput,
    updatedById: string,
    tx: Prisma.TransactionClient,
  ): Promise<number>;

  /** Drops the portrait of a member; the number of portraits removed. */
  deletePhoto(memberId: string, updatedById: string, tx: Prisma.TransactionClient): Promise<number>;

  /** The bytes of one portrait; `null` when the member has none. */
  findPhotoById(memberId: string): Promise<KfaMemberPhotoRow | null>;
}
