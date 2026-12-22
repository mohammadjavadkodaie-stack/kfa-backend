import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../auth/guards/auth.guard';
import type { PolicySubject } from '../auth/policy/access-policy';
import { Role } from '../auth/roles';
import { RequireStepUp } from '../auth/totp/step-up.guard';
import { getRequestId } from '../common/middleware/request-id.middleware';
import { SupportPageQueryDto, SupportStaffListQueryDto, SupportThreadIdDto } from './support.dto';
import { parseMessageBody } from './support-text';
import {
  SupportService,
  type SupportMessageView,
  type SupportStaffConversation,
  type SupportStaffThreadView,
} from './support.service';

/**
 * The staff side of support chat: `/admin/support/...`.
 *
 * Two layers guard the conversation. The role decorator admits ADMIN and OWNER,
 * and the staff gate has already refused any staff session that never proved a
 * second factor. On top of that, every route that returns a message - or changes
 * a thread - requires a fresh step-up, because a support conversation is
 * somebody's private report. The list is the one exception: it shows subjects,
 * status and who holds the thread, and nothing anybody wrote, so the panel can
 * render it before asking for the code that opens the content.
 *
 * Opening a thread claims it: the first staff member to look at an unclaimed,
 * open thread becomes its handler in one atomic step, and neither a hand-off nor
 * a release exists. Another admin can still read a held thread - and an owner's
 * read is written to the audit chain - but only the claimant and an owner may
 * answer or close it.
 */
@Controller('admin/support')
@Roles(Role.ADMIN, Role.OWNER)
export class SupportAdminController {
  constructor(private readonly support: SupportService) {}

  /** Subjects and claim state, newest activity first. No message content. */
  @Get('threads')
  async list(
    @Query() query: SupportStaffListQueryDto,
  ): Promise<{ threads: readonly SupportStaffThreadView[]; nextCursor: string | null }> {
    return this.support.listForStaff(query.status ?? 'OPEN', query.cursor);
  }

  /** One conversation; this is where an unclaimed thread is claimed. */
  @RequireStepUp()
  @Get('threads/:threadId')
  async conversation(
    @Param() params: SupportThreadIdDto,
    @Query() query: SupportPageQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<SupportStaffConversation> {
    return this.support.staffConversation(
      this.actor(request),
      params.threadId,
      getRequestId(request),
      query.before,
    );
  }

  /** The claimant's - or an owner's - answer, which tells the caller. */
  @RequireStepUp()
  @Post('threads/:threadId/messages')
  @HttpCode(HttpStatus.CREATED)
  async reply(
    @Param() params: SupportThreadIdDto,
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<SupportMessageView> {
    return this.support.staffReply(
      this.actor(request),
      params.threadId,
      parseMessageBody(body),
      getRequestId(request),
    );
  }

  /** Closes the thread for good. Final: there is no reopen route. */
  @RequireStepUp()
  @Post('threads/:threadId/close')
  @HttpCode(HttpStatus.OK)
  async close(
    @Param() params: SupportThreadIdDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<SupportStaffThreadView> {
    return this.support.staffClose(this.actor(request), params.threadId, getRequestId(request));
  }

  /** AuthGuard and RolesGuard run first, so a missing principal is a wiring bug. */
  private actor(request: AuthenticatedRequest): PolicySubject {
    const principal = request.auth;

    if (principal === undefined) throw new ForbiddenException();

    return { id: principal.userId, role: principal.role };
  }
}
