import { createHash } from 'node:crypto';
import { Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { PolicySubject } from '../auth/policy/access-policy';
import type { AccessPolicyContext } from '../auth/policy/access-policy.service';
import { PrismaService } from '../database/prisma.service';
import { MAX_MEMBERS } from './member.dto';
import type { MemberCreateInput, MemberPatchInput } from './member.dto';
import type { MemberPhotoUpload } from './member-photo.dto';
import {
  MEMBER_REPOSITORY,
  type KfaMemberPhotoRow,
  type KfaMemberRow,
  type MemberRepository,
} from './member.repository';

/** The closed set of audit actions this feature writes. */
export const MEMBER_AUDIT_ACTIONS = {
  CREATED: 'member.created',
  UPDATED: 'member.updated',
  DELETED: 'member.deleted',
  PHOTO_UPDATED: 'member.photo_updated',
  PHOTO_REMOVED: 'member.photo_removed',
} as const;

/** The audit target of a member route. */
const MEMBER_TARGET_TYPE = 'kfa_member';

/**
 * Staff-side board members: add, correct, remove members and their optional
 * portrait.
 *
 * Each write and its audit row share one transaction, like every other staff
 * write: a row whose actor was not recorded must not exist, so a failing audit
 * rolls the write back and answers 503. The audit records which columns changed,
 * never their values.
 */
@Injectable()
export class MembersService {
  constructor(
    @Inject(MEMBER_REPOSITORY) private readonly repository: MemberRepository,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(MembersService.name);
  }

  /** Adds one member and writes its audit row in the same transaction. */
  async create(
    input: MemberCreateInput,
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<KfaMemberRow> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.repository.create(
        { ...input, createdById: actor.id, updatedById: actor.id },
        tx,
      );

      await this.record(MEMBER_AUDIT_ACTIONS.CREATED, actor, row.id, context, tx, {
        memberId: row.id,
      });

      return row;
    });
  }

  /** Corrects one member; the audit records the changed column names only. */
  async update(
    memberId: string,
    input: MemberPatchInput,
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<KfaMemberRow> {
    const patch = { ...input, updatedById: actor.id };
    const fields = Object.keys(input);

    const row = await this.prisma.$transaction(async (tx) => {
      const changed = await this.repository.update(memberId, patch, tx);

      if (changed === 0) return null;

      await this.record(MEMBER_AUDIT_ACTIONS.UPDATED, actor, memberId, context, tx, {
        memberId,
        fields,
      });

      return this.repository.findById(memberId, tx);
    });

    if (row === null) throw new NotFoundException();

    return row;
  }

  /** Removes one member; a repeated delete is the same generic 404. */
  async delete(
    memberId: string,
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<void> {
    const removed = await this.prisma.$transaction(async (tx) => {
      const changed = await this.repository.delete(memberId, tx);

      if (changed === 0) return false;

      await this.record(MEMBER_AUDIT_ACTIONS.DELETED, actor, memberId, context, tx, { memberId });

      return true;
    });

    if (!removed) throw new NotFoundException();
  }

  /** The whole board in its printed order: one page holds every member. */
  list(): Promise<KfaMemberRow[]> {
    return this.repository.list(MAX_MEMBERS);
  }

  /** One member by id; a missing one is the generic 404. */
  async get(memberId: string): Promise<KfaMemberRow> {
    const row = await this.repository.findById(memberId);

    if (row === null) throw new NotFoundException();

    return row;
  }

  /**
   * Stores the optional portrait of a member, replacing any previous one. The
   * digest of the bytes is the ETag the public route answers with.
   */
  async replacePhoto(
    memberId: string,
    upload: MemberPhotoUpload,
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<KfaMemberRow> {
    const picture = {
      bytes: upload.bytes,
      contentType: upload.contentType,
      sizeBytes: upload.bytes.length,
      sha256: createHash('sha256').update(upload.bytes).digest('hex'),
    };

    const row = await this.prisma.$transaction(async (tx) => {
      const changed = await this.repository.upsertPhoto(memberId, picture, actor.id, tx);

      if (changed === 0) return null;

      await this.record(MEMBER_AUDIT_ACTIONS.PHOTO_UPDATED, actor, memberId, context, tx, {
        memberId,
        contentType: picture.contentType,
        sizeBytes: picture.sizeBytes,
      });

      return this.repository.findById(memberId, tx);
    });

    if (row === null) throw new NotFoundException();

    return row;
  }

  /** Drops the portrait of a member; a member without one keeps their card. */
  async clearPhoto(
    memberId: string,
    actor: PolicySubject,
    context: AccessPolicyContext,
  ): Promise<KfaMemberRow> {
    const row = await this.prisma.$transaction(async (tx) => {
      const removed = await this.repository.deletePhoto(memberId, actor.id, tx);

      if (removed > 0) {
        await this.record(MEMBER_AUDIT_ACTIONS.PHOTO_REMOVED, actor, memberId, context, tx, {
          memberId,
        });
      }

      return this.repository.findById(memberId, tx);
    });

    if (row === null) throw new NotFoundException();

    return row;
  }

  /** The bytes of one portrait; `null` when the member has none. */
  photo(memberId: string): Promise<KfaMemberPhotoRow | null> {
    return this.repository.findPhotoById(memberId);
  }

  /** One audit row, inside the caller's transaction. */
  private async record(
    action: string,
    actor: PolicySubject,
    memberId: string,
    context: AccessPolicyContext,
    tx: Prisma.TransactionClient,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.audit.record(
        {
          action,
          actorId: actor.id,
          actorRole: String(actor.role),
          targetType: MEMBER_TARGET_TYPE,
          targetId: memberId,
          requestId: context.requestId,
          ip: context.ip,
          metadata,
        },
        tx,
      );
    } catch {
      this.logger.warn({ requestId: context.requestId, action }, 'staff member audit failed');

      throw new ServiceUnavailableException();
    }
  }
}
