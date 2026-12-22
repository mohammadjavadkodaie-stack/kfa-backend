import { ConflictException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { CONTENT_RULES_REQUIRED_CODE } from '../../common/errors/error-response';
import { CONTENT_RULES_VERSION } from './media.constants';

/**
 * The content rules every uploader has to accept, and the record of who did.
 *
 * The rules themselves are text in the four message catalogs, keyed by a version
 * number that lives in code. Nothing on the wire decides the version: a caller
 * may only agree to the current one, and the acceptance is stored per account.
 * When the text changes, the number is bumped in a reviewed commit and every
 * account is asked once more before its next upload.
 */

export interface ContentRulesStatus {
  readonly version: number;
  readonly accepted: boolean;
  readonly acceptedAt: string | null;
  /**
   * The account asked not to see this version again. False means the upload
   * dialog comes back on the next visit; a newer version always answers false.
   */
  readonly hidden: boolean;
}

/** Re-exported for the callers that only import this module. */
export { CONTENT_RULES_REQUIRED_CODE };

export const CONTENT_RULES_REPOSITORY = Symbol('CONTENT_RULES_REPOSITORY');

export interface ContentRulesRepository {
  /** The accepted version of one account, or null when it never accepted any. */
  acceptedVersion(
    userId: string,
  ): Promise<{ version: number; acceptedAt: Date; hiddenVersion: number | null } | null>;
  /** Records the acceptance, replacing an older version; `hide` stores the dismissal. */
  accept(userId: string, version: number, at: Date, hide: boolean): Promise<void>;
}

@Injectable()
export class PrismaContentRulesRepository implements ContentRulesRepository {
  constructor(private readonly prisma: PrismaService) {}

  async acceptedVersion(
    userId: string,
  ): Promise<{ version: number; acceptedAt: Date; hiddenVersion: number | null } | null> {
    const row = await this.prisma.contentRulesAcceptance.findUnique({
      where: { userId },
      select: { version: true, acceptedAt: true, hiddenVersion: true },
    });

    return row;
  }

  async accept(userId: string, version: number, at: Date, hide: boolean): Promise<void> {
    await this.prisma.contentRulesAcceptance.upsert({
      where: { userId },
      create: { userId, version, acceptedAt: at, hiddenVersion: hide ? version : null },
      update: { version, acceptedAt: at, ...(hide ? { hiddenVersion: version } : {}) },
    });
  }
}

@Injectable()
export class ContentRulesService {
  constructor(
    @Inject(CONTENT_RULES_REPOSITORY) private readonly repository: ContentRulesRepository,
  ) {}

  async status(userId: string): Promise<ContentRulesStatus> {
    const accepted = await this.repository.acceptedVersion(userId);

    return {
      version: CONTENT_RULES_VERSION,
      accepted: accepted !== null && accepted.version === CONTENT_RULES_VERSION,
      acceptedAt: accepted?.acceptedAt.toISOString() ?? null,
      hidden:
        accepted !== null &&
        accepted.version === CONTENT_RULES_VERSION &&
        accepted.hiddenVersion === CONTENT_RULES_VERSION,
    };
  }

  /**
   * Records the acceptance of the current version. An older or a made-up version
   * is a 409: the client has stale text on screen and has to reload it.
   */
  async accept(
    userId: string,
    request: { readonly version: number; readonly hide: boolean },
  ): Promise<ContentRulesStatus> {
    if (request.version !== CONTENT_RULES_VERSION) throw new ConflictException();

    await this.repository.accept(userId, request.version, new Date(), request.hide);

    return this.status(userId);
  }

  /** The upload gate: no accepted rules, no upload. */
  async requireAccepted(userId: string): Promise<void> {
    const status = await this.status(userId);

    if (!status.accepted) {
      throw new ForbiddenException({ code: CONTENT_RULES_REQUIRED_CODE });
    }
  }
}
