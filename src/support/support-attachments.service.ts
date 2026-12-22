import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import type { PolicySubject } from '../auth/policy/access-policy';
import { ENV } from '../config/config.module';
import type { Env } from '../config/env';
import { DocumentCryptoService } from '../documents/document-crypto.service';
import {
  DOCUMENT_STORAGE,
  createObjectKey,
  type DocumentStorage,
} from '../documents/document-storage';
import { DocumentIngestService } from '../documents/ingest/document-ingest.service';
import { DocumentIngestError } from '../documents/ingest/ingest.errors';
import type { ClaimedType } from '../documents/ingest/image-type';
import { SUPPORT_FILE_TYPES, detectSupportFileKind } from '../documents/ingest/support-file-type';
import { SUPPORT_REPOSITORY, type SupportRepository } from './support.repository';
import { SUPPORT_ATTACHMENTS_PER_MESSAGE, SupportService } from './support.service';
import type { SupportAttachmentRecord, SupportContentType } from './support.types';
import {
  issueSupportDownloadToken,
  verifySupportDownloadToken,
  SUPPORT_DOWNLOAD_TTL_SECONDS,
} from './support-download-token';

/** What a caller sees about a file: its id, its type, its size. Nothing else. */
export interface SupportAttachmentUploadView {
  readonly id: string;
  readonly contentType: string;
  readonly sizeBytes: number;
}

/** The short-lived link: a path on this API, and how long it lives. */
export interface SupportAttachmentLink {
  readonly path: string;
  readonly expiresInSeconds: number;
}

/** The decrypted bytes behind a redeemed link. */
export interface SupportAttachmentBytes {
  readonly bytes: Buffer;
  readonly contentType: SupportContentType;
  readonly sizeBytes: number;
}

/**
 * Support attachments: screenshots, stored like identity documents.
 *
 * The pipeline is the one that already exists - size window, format from the
 * magic bytes, metadata stripping, antivirus scan on the stripped bytes,
 * AES-256-GCM envelope, opaque object key - so there is no second answer in the
 * codebase to "may this file be kept". A video, an executable, a script, an HTML
 * page and an SVG are refused because the pipeline only produces two formats.
 *
 * Reading is only ever through a short-lived signed link: the bytes are never
 * embedded in a JSON answer where they would end up in a cache or a log.
 */
@Injectable()
export class SupportAttachmentsService {
  private readonly secret: string | undefined;

  constructor(
    @Inject(SUPPORT_REPOSITORY) private readonly repository: SupportRepository,
    private readonly support: SupportService,
    private readonly ingest: DocumentIngestService,
    private readonly crypto: DocumentCryptoService,
    @Inject(DOCUMENT_STORAGE) private readonly storage: DocumentStorage,
    @Inject(ENV) env: Pick<Env, 'DOCUMENT_VIEW_TOKEN_SECRET'>,
    private readonly logger: PinoLogger,
  ) {
    this.secret = env.DOCUMENT_VIEW_TOKEN_SECRET;
  }

  /**
   * Attaches one screenshot to one of the caller's own messages.
   *
   * The message must belong to a thread the caller opened, the thread must still
   * be open, and a message may carry at most three files. Anything else is the
   * same generic answer a missing message gets, so the route cannot be used to
   * probe other conversations.
   */
  async upload(
    actor: PolicySubject,
    messageId: string,
    upload: ClaimedType & { readonly bytes: Buffer },
  ): Promise<SupportAttachmentUploadView> {
    const message = await this.repository.findMessage(messageId);

    if (message === null || message.authorUserId !== actor.id) throw new NotFoundException();

    const thread = await this.repository.findThread(message.threadId);

    if (thread === null || thread.ownerUserId !== actor.id) throw new NotFoundException();
    if (thread.status !== 'OPEN') throw new ConflictException();

    const existing = await this.repository.countAttachments(message.id);

    if (existing >= SUPPORT_ATTACHMENTS_PER_MESSAGE) throw new UnprocessableEntityException();

    // The kind comes from the bytes; the declared type is not consulted, so a
    // renamed file cannot pass and the stored type is always the real one.
    const kind = detectSupportFileKind(upload.bytes);

    // The pipeline's own refusal, so a caller cannot tell "wrong format" from
    // "too many files" or "infected" - the same answer the photos and the
    // identity documents give.
    if (kind === null) throw new DocumentIngestError();

    const ingested =
      kind === 'jpeg' || kind === 'png'
        ? // An image keeps the full pipeline: metadata stripped, then scanned.
          await this.ingest.process({ bytes: upload.bytes })
        : // Anything else has no sanitizer, so it is scanned and stored as it is.
          await this.ingest.scanOnly(upload.bytes);
    const contentType = SUPPORT_FILE_TYPES[kind].contentType as SupportContentType;
    const objectKey = createObjectKey();
    const sealed = await this.crypto.encrypt(ingested.bytes, objectKey);

    try {
      await this.storage.put(objectKey, sealed.ciphertext);
    } catch {
      this.logger.warn({ action: 'support.attachment_upload', stage: 'storage' }, 'store failed');

      throw new ServiceUnavailableException();
    }

    try {
      const saved = await this.repository.insertAttachment({
        threadId: thread.id,
        messageId: message.id,
        uploadedByUserId: actor.id,
        objectKey,
        contentType,
        sizeBytes: ingested.bytes.length,
        sha256: ingested.sha256,
        keyId: sealed.keyId,
        wrappedDek: sealed.wrappedDek,
        iv: sealed.iv,
        authTag: sealed.authTag,
      });

      return {
        id: saved.id,
        contentType: saved.contentType,
        sizeBytes: saved.sizeBytes,
      };
    } catch {
      // The row did not land, so the blob must not either.
      await this.discard(objectKey);
      this.logger.warn(
        { action: 'support.attachment_upload', stage: 'persist' },
        'row not written',
      );

      throw new ServiceUnavailableException();
    }
  }

  /**
   * Mints the link a caller follows to read one file. The decision is the read
   * decision of the thread, made from fresh rows, and an owner's download is
   * written to the trail before the link exists.
   */
  async issueLink(
    actor: PolicySubject,
    attachmentId: string,
    requestId: string,
  ): Promise<SupportAttachmentLink> {
    const { attachment } = await this.support.attachmentFor(actor, attachmentId, requestId);

    return {
      path: this.mint(attachment, actor.id),
      expiresInSeconds: SUPPORT_DOWNLOAD_TTL_SECONDS,
    };
  }

  /** Verifies the link and returns the decrypted file, or one generic 404. */
  async redeem(token: unknown): Promise<SupportAttachmentBytes> {
    const secret = this.requireSecret();
    const claims = verifySupportDownloadToken({ secret, token, nowMs: Date.now() });

    // A bad signature, an expired link and a foreign one are one answer.
    if (claims === null) throw new NotFoundException();

    const attachment = await this.repository.findAttachment(claims.attachmentId);

    if (attachment === null || attachment.status !== 'ACTIVE') throw new NotFoundException();

    const ciphertext = await this.read(attachment.objectKey);
    const bytes = await this.decrypt(attachment, ciphertext);

    if (bytes.length !== attachment.sizeBytes) throw new NotFoundException();

    return { bytes, contentType: attachment.contentType, sizeBytes: bytes.length };
  }

  private mint(attachment: SupportAttachmentRecord, viewerUserId: string): string {
    const secret = this.requireSecret();
    const issued = issueSupportDownloadToken({
      secret,
      attachmentId: attachment.id,
      viewerUserId,
      nowMs: Date.now(),
    });
    // `viewerUserId` only binds the link to the record; the redemption is
    // authenticated by the signature, not by a session, because a download is a
    // plain browser navigation.
    return `/support/files/${issued.token}`;
  }

  private requireSecret(): string {
    if (this.secret === undefined) throw new ServiceUnavailableException();

    return this.secret;
  }

  private async read(objectKey: string): Promise<Buffer> {
    try {
      return await this.storage.get(objectKey);
    } catch {
      this.logger.warn({ action: 'support.attachment_read', stage: 'storage' }, 'read failed');

      throw new ServiceUnavailableException();
    }
  }

  private async decrypt(attachment: SupportAttachmentRecord, ciphertext: Buffer): Promise<Buffer> {
    try {
      return await this.crypto.decrypt(
        {
          ciphertext,
          iv: attachment.iv,
          authTag: attachment.authTag,
          wrappedDek: attachment.wrappedDek,
          keyId: attachment.keyId,
        },
        attachment.objectKey,
      );
    } catch {
      this.logger.warn({ action: 'support.attachment_read', stage: 'decrypt' }, 'decrypt failed');

      throw new ServiceUnavailableException();
    }
  }

  /** Best effort: the upload has already failed and the key never left the server. */
  private async discard(objectKey: string): Promise<void> {
    try {
      await this.storage.delete(objectKey);
    } catch {
      // Nothing else to do, and nothing to tell the caller.
    }
  }
}
