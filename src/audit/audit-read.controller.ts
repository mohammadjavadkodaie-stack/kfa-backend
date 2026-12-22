import { Controller, Get, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../auth/roles';
import { parseAuditReadQuery } from './audit-read.dto';
import { AuditReadService, type AuditReadPage } from './audit-read.service';

/**
 * `GET /admin/audit` — the owner's read of the append-only trail.
 *
 * Owners only, deliberately: an admin decides accounts, and handing them the
 * trail of everyone's actions would widen that role beyond what it is for. The
 * route is read-only, so it asks for no step-up; the session gate and the role
 * check are the whole authority, and the module marks the answer `no-store`
 * because one page of it describes other accounts.
 */
@Controller('admin/audit')
export class AuditReadController {
  constructor(private readonly audit: AuditReadService) {}

  @Roles(Role.OWNER)
  @Get()
  async list(@Query() query: unknown): Promise<AuditReadPage> {
    return this.audit.page(parseAuditReadQuery(query));
  }
}
