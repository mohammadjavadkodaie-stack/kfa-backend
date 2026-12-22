import {
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  InternalServerErrorException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { Response } from 'express';
import { Authenticated } from '../auth/decorators/authenticated.decorator';
import type { AuthenticatedRequest } from '../auth/guards/auth.guard';
import type { PolicySubject } from '../auth/policy/access-policy';
import { Public } from '../common/decorators/public.decorator';
import { writeTooManyRequests, type ErrorResponseBody } from '../common/errors/error-response';
import { getRequestId } from '../common/middleware/request-id.middleware';
import { DocumentIngestError } from '../documents/ingest/ingest.errors';
import {
  SUPPORT_FILE_TYPES,
  SUPPORT_UPLOAD_MEDIA_TYPES,
} from '../documents/ingest/support-file-type';
import { extensionOf } from '../documents/ingest/support-file-type';
import { RateLimitService } from '../rate-limit/rate-limit.service';
import {
  SupportAttachmentsService,
  type SupportAttachmentLink,
  type SupportAttachmentUploadView,
} from './support-attachments.service';
import { SupportAttachmentIdDto, SupportUploadQueryDto } from './support.dto';

/** The second route that takes a file as its body; `configureApp` binds the parser here. */
export const SUPPORT_ATTACHMENT_UPLOAD_PATH = '/support/attachments';

/** The only media types the raw parser reads; nothing else is ever buffered. */
/** The declared types the raw parser buffers. The bytes decide what is kept. */
export const SUPPORT_ATTACHMENT_MEDIA_TYPES = SUPPORT_UPLOAD_MEDIA_TYPES;

export const SUPPORT_ATTACHMENT_UPLOAD_RATE_LIMIT_SCOPE = 'support-attachment-upload';
export const SUPPORT_ATTACHMENT_LINK_RATE_LIMIT_SCOPE = 'support-attachment-link';
export const SUPPORT_ATTACHMENT_FILE_RATE_LIMIT_SCOPE = 'support-attachment-file';

/** Uploads cost a scan, an encryption and a write; links are cheap but logged. */
export const SUPPORT_ATTACHMENT_UPLOAD_LIMITS = [
  { limit: 3, windowSeconds: 60 },
  { limit: 20, windowSeconds: 3_600 },
] as const;

export const SUPPORT_ATTACHMENT_LINK_LIMITS = [{ limit: 30, windowSeconds: 60 }] as const;

/** The bytes route is unauthenticated, so it is limited per address. */
export const SUPPORT_ATTACHMENT_FILE_LIMITS = [{ limit: 60, windowSeconds: 60 }] as const;

/**
 * Attachments: upload one, mint a short-lived link, follow it.
 *
 * The upload takes the file as the raw body, so a multipart parser - and the
 * file names and extra parts that come with it - is not part of this API at all.
 * The link route returns a path on this server; the only way to read the bytes is
 * `GET /support/files/:token`, whose credential is the signed path itself, which
 * is why it is `@Public()`: a download is a browser navigation that cannot carry
 * an `Authorization` header. The link's short life and its `no-store` answer are
 * what stand in for a session there.
 */
@Controller('support')
export class SupportAttachmentsController {
  constructor(
    private readonly attachments: SupportAttachmentsService,
    private readonly rateLimit: RateLimitService,
  ) {}

  /** `POST /support/attachments?message=...` with the file as the body. */
  @Authenticated()
  @Post('attachments')
  @HttpCode(HttpStatus.CREATED)
  async upload(
    @Query() query: SupportUploadQueryDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SupportAttachmentUploadView | ErrorResponseBody> {
    const actor = this.actor(request);
    const claimedMime = this.claimedMime(request);
    const bytes = this.body(request);
    const refusal = await this.consume(
      SUPPORT_ATTACHMENT_UPLOAD_RATE_LIMIT_SCOPE,
      SUPPORT_ATTACHMENT_UPLOAD_LIMITS,
      actor.id,
      request,
      response,
    );

    if (refusal !== null) return refusal;

    try {
      return await this.attachments.upload(actor, query.message, { bytes, claimedMime });
    } catch (error) {
      if (error instanceof DocumentIngestError) throw new UnprocessableEntityException();

      throw error;
    }
  }

  /** `POST /support/attachments/:id/link`: a signed path and its lifetime. */
  @Authenticated()
  @Post('attachments/:attachmentId/link')
  @HttpCode(HttpStatus.CREATED)
  async link(
    @Param() params: SupportAttachmentIdDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SupportAttachmentLink | ErrorResponseBody> {
    const actor = this.actor(request);
    const refusal = await this.consume(
      SUPPORT_ATTACHMENT_LINK_RATE_LIMIT_SCOPE,
      SUPPORT_ATTACHMENT_LINK_LIMITS,
      actor.id,
      request,
      response,
    );

    if (refusal !== null) return refusal;

    return this.attachments.issueLink(actor, params.attachmentId, getRequestId(request));
  }

  /**
   * The bytes behind a link. Public because the token is the credential; every
   * answer is `no-store`, `nosniff`, sandboxed and served as a download, so the
   * file can never run as a document on this origin.
   */
  @Public()
  @Get('files/:token')
  async file(
    @Param('token') token: string,
    @Req() request: AuthenticatedRequest,
    @Res() response: Response,
  ): Promise<void> {
    this.harden(response);

    const decision = await this.rateLimit.consume({
      scope: SUPPORT_ATTACHMENT_FILE_RATE_LIMIT_SCOPE,
      identifier: this.address(request),
      ...SUPPORT_ATTACHMENT_FILE_LIMITS[0],
    });

    if (!decision.allowed) {
      response.json(writeTooManyRequests(response, request, decision.retryAfterSeconds));
      return;
    }

    const file = await this.attachments.redeem(token);

    // A type outside the table cannot come from the upload gate; refusing it here
    // keeps a hand-edited row from turning the download into something else.
    const known = Object.values(SUPPORT_FILE_TYPES).some(
      (type) => type.contentType === file.contentType,
    );

    if (!known) throw new InternalServerErrorException();

    response.setHeader('Content-Type', file.contentType);
    // A stable, type-based name: the stored row has no file name of its own, and
    // the token must never become one.
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="attachment.${extensionOf(file.contentType)}"`,
    );
    response.setHeader('Content-Length', String(file.bytes.length));
    response.status(HttpStatus.OK);
    response.end(file.bytes);
  }

  private harden(response: Response): void {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Pragma', 'no-cache');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    // A download, never an inline render: the file is the caller's, the origin is
    // ours, and the two must not mix.
    response.setHeader('Content-Disposition', 'attachment');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    response.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  }

  /** AuthGuard runs first, so a missing principal is a wiring bug, not input. */
  private actor(request: AuthenticatedRequest): PolicySubject {
    const principal = request.auth;

    if (principal === undefined) throw new ForbiddenException();

    return { id: principal.userId, role: principal.role };
  }

  private claimedMime(request: AuthenticatedRequest): string {
    const header = request.headers['content-type'];

    if (typeof header !== 'string') throw new UnsupportedMediaTypeException();

    const essence = header.split(';')[0]?.trim().toLowerCase();

    if (!SUPPORT_ATTACHMENT_MEDIA_TYPES.some((type) => type === essence)) {
      throw new UnsupportedMediaTypeException();
    }

    return header;
  }

  private body(request: AuthenticatedRequest): Buffer {
    const body: unknown = request.body;

    if (!Buffer.isBuffer(body) || body.length === 0) throw new UnprocessableEntityException();

    return body;
  }

  private async consume(
    scope: string,
    limits: readonly { readonly limit: number; readonly windowSeconds: number }[],
    userId: string,
    request: AuthenticatedRequest,
    response: Response,
  ): Promise<ErrorResponseBody | null> {
    for (const limit of limits) {
      const decision = await this.rateLimit.consume({ scope, identifier: userId, ...limit });

      if (!decision.allowed) {
        return writeTooManyRequests(response, request, decision.retryAfterSeconds);
      }
    }

    return null;
  }

  private address(request: AuthenticatedRequest): string {
    return request.ip ?? request.socket?.remoteAddress ?? 'unknown';
  }
}
