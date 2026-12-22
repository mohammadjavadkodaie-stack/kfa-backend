import { IsIn, IsOptional, IsUUID } from 'class-validator';

/**
 * The only things a caller may say about a conversation besides its text.
 *
 * The global pipe whitelists these fields and refuses anything else, so there is
 * no owner, no claim and no status to supply: those are decided by the server.
 */

export class SupportThreadIdDto {
  @IsUUID()
  threadId!: string;
}

export class SupportAttachmentIdDto {
  @IsUUID()
  attachmentId!: string;
}

export class SupportUploadQueryDto {
  /** The message the file belongs to; the body is the file itself. */
  @IsUUID()
  message!: string;
}

export class SupportPageQueryDto {
  /** Opaque to the client: the previous page's last id. */
  @IsOptional()
  @IsUUID()
  before?: string;
}

export class SupportThreadListQueryDto {
  @IsOptional()
  @IsUUID()
  cursor?: string;
}

export class SupportStaffListQueryDto {
  @IsOptional()
  @IsIn(['OPEN', 'CLOSED', 'ALL'])
  status?: 'OPEN' | 'CLOSED' | 'ALL';

  @IsOptional()
  @IsUUID()
  cursor?: string;
}
