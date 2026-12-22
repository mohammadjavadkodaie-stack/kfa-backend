import { Controller, Get } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../auth/roles';
import { OwnerSeatsService, type OwnerSeatsView } from './owner-seats.service';

/**
 * `GET /admin/ownership` — who holds the two owner seats.
 *
 * Owners only, and read-only by construction: the answer describes two accounts,
 * so the module marks it `no-store` and there is no POST, PATCH or DELETE here.
 * Seats change only through the operator CLI.
 */
@Controller('admin/ownership')
export class OwnershipController {
  constructor(private readonly seats: OwnerSeatsService) {}

  @Roles(Role.OWNER)
  @Get()
  async list(): Promise<OwnerSeatsView> {
    return this.seats.list();
  }
}
