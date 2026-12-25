import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { isMemberId, MAX_MEMBERS, type MemberLanguage, type PublicMemberQuery } from './member.dto';
import {
  MEMBER_REPOSITORY,
  type KfaMemberPhotoRow,
  type KfaMemberRow,
  type MemberRepository,
} from './member.repository';

/**
 * The public face of the board members page (stage 30).
 *
 * Every member carries the role and biography of the reader's language; a
 * column that language does not have yet falls back to Persian, field by field,
 * so a half-translated member never shows an empty role. Only the resolved text
 * leaves the API: the other languages and the staff attribution columns stay
 * behind.
 */

export interface PublicMember {
  readonly id: string;
  readonly fullName: string;
  readonly role: string;
  readonly bio: string | null;
  /** Path on this API (with a version query), or `null` without a portrait. */
  readonly photoUrl: string | null;
}

export interface PublicMembersList {
  readonly items: PublicMember[];
}

/** Where the portrait of a member is served from; the site prefixes its API base. */
export const MEMBER_PHOTO_PATH_PREFIX = '/public/members';

function suffixOf(language: MemberLanguage): string {
  return language.charAt(0).toUpperCase() + language.slice(1);
}

function rowField(row: KfaMemberRow, key: string): string | null {
  const value = (row as unknown as Record<string, unknown>)[key];

  return typeof value === 'string' ? value : null;
}

/** The text of one column in the reader's language, or the Persian one. */
function pick(row: KfaMemberRow, field: 'role' | 'bio', language: MemberLanguage) {
  const localized = language === 'fa' ? null : rowField(row, `${field}${suffixOf(language)}`);
  return localized ?? rowField(row, `${field}Fa`);
}

function toItem(row: KfaMemberRow, language: MemberLanguage): PublicMember {
  const version =
    row.photoUpdatedAt === null ? null : Math.floor(row.photoUpdatedAt.getTime() / 1_000);

  return {
    id: row.id,
    fullName: row.fullName,
    role: pick(row, 'role', language) ?? row.roleFa,
    bio: pick(row, 'bio', language),
    photoUrl: version === null ? null : `${MEMBER_PHOTO_PATH_PREFIX}/${row.id}/photo?v=${version}`,
  };
}

@Injectable()
export class PublicMembersService {
  constructor(@Inject(MEMBER_REPOSITORY) private readonly repository: MemberRepository) {}

  /** The whole board in its printed order, in the reader's language. */
  async list(query: PublicMemberQuery): Promise<PublicMembersList> {
    const rows = await this.repository.list(MAX_MEMBERS);

    return { items: rows.map((row) => toItem(row, query.locale)) };
  }

  /** A malformed id is answered with the same generic 404 as a missing member. */
  async read(memberId: string, language: MemberLanguage): Promise<PublicMember> {
    if (!isMemberId(memberId)) throw new NotFoundException();

    const row = await this.repository.findById(memberId);

    if (row === null) throw new NotFoundException();

    return toItem(row, language);
  }

  /** The portrait of one member; `null` when the member has none. */
  photo(memberId: string): Promise<KfaMemberPhotoRow | null> {
    if (!isMemberId(memberId)) return Promise.resolve(null);

    return this.repository.findPhotoById(memberId);
  }
}
