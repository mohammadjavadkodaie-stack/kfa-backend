import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { Authenticated } from '../auth/decorators/authenticated.decorator';
import type { AuthenticatedRequest } from '../auth/guards/auth.guard';
import type { PolicySubject } from '../auth/policy/access-policy';
import { getRequestId } from '../common/middleware/request-id.middleware';
import { parseNationalIdBody } from './membership.dto';
import { MembershipService, type MembershipView } from './membership.service';

/**
 * The member's own membership card.
 *
 *   GET  /athlete/membership-card                the card and why it is (not) valid
 *   PUT  /athlete/membership-card/national-id    the number the card prints
 *   POST /athlete/membership-card                issues the card of the open period
 *   GET  /athlete/membership-card/document       the printable PDF
 *
 * There is no id in any path: the owner is the verified principal, so one
 * account can never address another one's card. The routes carry
 * `@Authenticated()` and no role marker, because every signed-in account may
 * keep a resume - whether it may hold a card is decided by the stored review
 * status, not by a role.
 */
@Controller('athlete/membership-card')
export class AthleteMembershipController {
  constructor(private readonly membership: MembershipService) {}

  @Authenticated()
  @Get()
  read(@Req() request: AuthenticatedRequest): Promise<MembershipView> {
    return this.membership.readOwn(this.actor(request));
  }

  @Authenticated()
  @Put('national-id')
  saveNationalId(
    // zod is the whole gate, so the global pipe skips the untyped body.
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ readonly nationalId: string }> {
    const { nationalId } = parseNationalIdBody(body);

    return this.membership.saveNationalId(this.actor(request), nationalId, this.context(request));
  }

  @Authenticated()
  @Post()
  @HttpCode(HttpStatus.CREATED)
  issue(@Req() request: AuthenticatedRequest): Promise<MembershipView> {
    return this.membership.issue(this.actor(request), this.context(request));
  }

  /**
   * The PDF is downloaded, not opened by the browser: the name is set from the
   * serial and the answer is never cached, because a revocation has to reach the
   * next download.
   */
  @Authenticated()
  @Get('document')
  async document(
    @Req() request: AuthenticatedRequest,
    @Res() response: Response,
  ): Promise<void> {
    const { bytes, filename } = await this.membership.document(
      this.actor(request),
      this.context(request),
    );

    response.setHeader('Content-Type', 'application/pdf');
    response.setHeader('Content-Length', String(bytes.length));
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.status(HttpStatus.OK);
    response.end(bytes);
  }

  /** AuthGuard runs first, so a missing principal is a wiring bug, not input. */
  private actor(request: AuthenticatedRequest): PolicySubject {
    const principal = request.auth;

    if (principal === undefined) throw new ForbiddenException();

    return { id: principal.userId, role: principal.role };
  }

  private context(request: AuthenticatedRequest) {
    return { requestId: getRequestId(request), ip: request.ip ?? null };
  }
}