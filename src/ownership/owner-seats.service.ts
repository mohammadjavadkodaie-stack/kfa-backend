import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { OWNER_SEATS, ownerSeatOf, type OwnerSeat } from './owner-seats';

/**
 * One seat as the panel shows it. An allowlist: a username, a masked-free email
 * for the owners themselves, the state, whether a second factor exists and when
 * the account was provisioned. No password hash, no TOTP secret, no session.
 */
export interface OwnerSeatView {
  readonly seat: OwnerSeat;
  readonly username: string | null;
  readonly email: string | null;
  readonly status: 'ACTIVE' | 'BLOCKED' | null;
  readonly secondFactor: 'enrolled' | 'missing' | null;
  readonly createdAt: string | null;
}

export interface OwnerSeatsView {
  readonly seats: readonly OwnerSeatView[];
  /** True when both seats are held; a free seat is provisioned by the operator. */
  readonly complete: boolean;
}

/**
 * Read-only view of the two owner seats.
 *
 * There is no write path here on purpose. Seats are provisioned, rotated and
 * disabled by the operator CLI, which connects with the break-glass role: no
 * HTTP caller - not an admin, not the other owner - can create, move or remove a
 * seat, so ownership cannot be taken over through the API.
 */
@Injectable()
export class OwnerSeatsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(): Promise<OwnerSeatsView> {
    const owners = await this.prisma.user.findMany({
      where: { role: 'OWNER' },
      select: {
        username: true,
        email: true,
        status: true,
        isEmergencyOwner: true,
        createdAt: true,
        totpCredential: { select: { confirmedAt: true } },
      },
      orderBy: { createdAt: 'asc' },
    });

    const bySeat = new Map<OwnerSeat, OwnerSeatView>();

    for (const owner of owners) {
      const seat = ownerSeatOf({ role: 'OWNER', isEmergencyOwner: owner.isEmergencyOwner });

      if (seat === null) continue;

      bySeat.set(seat, {
        seat,
        username: owner.username,
        email: owner.email,
        status: owner.status,
        secondFactor: owner.totpCredential?.confirmedAt == null ? 'missing' : 'enrolled',
        createdAt: owner.createdAt.toISOString(),
      });
    }

    const seats = OWNER_SEATS.map(
      (seat): OwnerSeatView =>
        bySeat.get(seat) ?? {
          seat,
          username: null,
          email: null,
          status: null,
          secondFactor: null,
          createdAt: null,
        },
    );

    return { seats, complete: seats.every((entry) => entry.username !== null) };
  }
}
