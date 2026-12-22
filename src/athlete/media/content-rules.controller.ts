import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import { Authenticated } from '../../auth/decorators/authenticated.decorator';
import type { AuthenticatedRequest } from '../../auth/guards/auth.guard';
import { Public } from '../../common/decorators/public.decorator';
import { ContentRulesService, type ContentRulesStatus } from './content-rules';
import { CONTENT_RULES_VERSION } from './media.constants';
import { parseRulesAcceptance } from './video.dto';

/**
 * The content rules, in two shapes.
 *
 * `GET /content-rules` is public and answers only the current version, which is
 * what the always-readable page needs; the text lives in the message catalog of
 * the visitor's language. The two athlete routes say whether this account has
 * accepted that version, and record it.
 */
@Controller('content-rules')
export class PublicContentRulesController {
  @Public()
  @Get()
  current(): { version: number } {
    return { version: CONTENT_RULES_VERSION };
  }
}

@Controller('athlete/content-rules')
@Authenticated()
export class AthleteContentRulesController {
  constructor(private readonly rules: ContentRulesService) {}

  @Get()
  status(@Req() request: AuthenticatedRequest): Promise<ContentRulesStatus> {
    return this.rules.status(this.userId(request));
  }

  @Post('accept')
  @HttpCode(HttpStatus.OK)
  async accept(
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<ContentRulesStatus> {
    return this.rules.accept(this.userId(request), parseRulesAcceptance(body));
  }

  private userId(request: AuthenticatedRequest): string {
    const principal = request.auth;

    if (principal === undefined) throw new ForbiddenException();

    return principal.userId;
  }
}
