import type { PrismaService } from '../database/prisma.service';
import { OwnerSeatsService } from './owner-seats.service';

const PRIMARY_ID = '11111111-1111-4111-8111-111111111111';
const EMERGENCY_ID = '22222222-2222-4222-8222-222222222222';

class FakePrisma {
  rows: Record<string, unknown>[] = [];
  lastQuery: unknown = null;

  readonly user = {
    findMany: async (args: unknown) => {
      this.lastQuery = args;

      return this.rows;
    },
  };
}

function build(rows: Record<string, unknown>[]) {
  const prisma = new FakePrisma();
  prisma.rows = rows;

  return { service: new OwnerSeatsService(prisma as unknown as PrismaService), prisma };
}

const owner = (overrides: Record<string, unknown> = {}) => ({
  username: 'owner',
  email: 'owner@kfa.example',
  status: 'ACTIVE',
  isEmergencyOwner: false,
  createdAt: new Date('2026-12-01T00:00:00.000Z'),
  totpCredential: { confirmedAt: new Date('2026-12-01T00:00:00.000Z') },
  ...overrides,
});

describe('OwnerSeatsService', () => {
  it('always answers both seats, filled or free', async () => {
    const { service, prisma } = build([owner()]);

    const view = await service.list();

    expect(prisma.lastQuery).toMatchObject({ where: { role: 'OWNER' } });
    expect(view.seats.map((seat) => seat.seat)).toEqual(['primary', 'emergency']);
    expect(view.seats[0]).toMatchObject({
      username: 'owner',
      secondFactor: 'enrolled',
      status: 'ACTIVE',
    });
    expect(view.seats[1]).toEqual({
      seat: 'emergency',
      username: null,
      email: null,
      status: null,
      secondFactor: null,
      createdAt: null,
    });
    expect(view.complete).toBe(false);
  });

  it('reports both seats held and a missing second factor', async () => {
    const { service } = build([
      owner({ username: 'first' }),
      owner({
        username: 'second',
        isEmergencyOwner: true,
        totpCredential: null,
      }),
    ]);

    const view = await service.list();

    expect(view.complete).toBe(true);
    expect(view.seats[1]).toMatchObject({ username: 'second', secondFactor: 'missing' });
  });

  it('says nothing beyond the allowlist', async () => {
    const { service } = build([owner()]);

    const seat = (await service.list()).seats[0];

    expect(Object.keys(seat ?? {}).sort()).toEqual([
      'createdAt',
      'email',
      'seat',
      'secondFactor',
      'status',
      'username',
    ]);
  });
});
