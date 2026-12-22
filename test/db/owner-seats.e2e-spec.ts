import { randomBytes } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { createBreakGlassPrisma, describeWithBreakGlass } from './helpers/database';

/**
 * The two owner seats, at the database (stage 15).
 *
 * The API refuses every owner-level write, so the guarantees that matter most
 * live here: exactly one row per seat, never a third owner, an owner row that
 * cannot be deleted, a seat that cannot be moved and an owner that cannot be
 * demoted - not even through a raw UPDATE.
 */

const phone = (): string => `+1555${1_000_000 + (randomBytes(4).readUInt32BE(0) % 9_000_000)}`;
const username = (prefix: string): string => `${prefix}_${randomBytes(6).toString('hex')}`;

describeWithBreakGlass('owner seats (PostgreSQL)', () => {
  let privileged: PrismaClient;
  const seeded: string[] = [];

  beforeAll(() => {
    privileged = createBreakGlassPrisma();
  });

  afterAll(async () => {
    // The trigger protects the rows against DELETE, so the suite lifts it for its
    // own cleanup only, and deletes exactly the rows it inserted.
    if (seeded.length > 0) {
      await privileged.$executeRawUnsafe(
        'ALTER TABLE users DISABLE TRIGGER "users_owner_seat_guard"',
      );
      await privileged.$executeRawUnsafe('DELETE FROM users WHERE id = ANY($1::uuid[])', seeded);
      await privileged.$executeRawUnsafe(
        'ALTER TABLE users ENABLE TRIGGER "users_owner_seat_guard"',
      );
    }

    await privileged.$disconnect();
  });

  async function existing(seat: 'primary' | 'emergency'): Promise<string | null> {
    const rows = await privileged.$queryRawUnsafe<{ id: string }[]>(
      `SELECT id::text AS id FROM users WHERE role = 'OWNER' AND is_emergency_owner = $1 LIMIT 1`,
      seat === 'emergency',
    );

    return rows[0]?.id ?? null;
  }

  async function ensureSeat(seat: 'primary' | 'emergency'): Promise<string> {
    const found = await existing(seat);

    if (found !== null) return found;

    const rows = await privileged.$queryRawUnsafe<{ id: string }[]>(
      `INSERT INTO users (phone, username, role, is_emergency_owner)
       VALUES ($1, $2, 'OWNER', $3)
       RETURNING id::text AS id`,
      phone(),
      username(seat === 'primary' ? 'own' : 'emg'),
      seat === 'emergency',
    );
    const row = rows[0];

    if (row === undefined) throw new Error('seeding an owner returned no row');

    seeded.push(row.id);

    return row.id;
  }

  it('holds one row per seat and refuses a third owner', async () => {
    const primary = await ensureSeat('primary');
    const emergency = await ensureSeat('emergency');

    expect(primary).not.toBe(emergency);

    await expect(
      privileged.$executeRawUnsafe(
        `INSERT INTO users (phone, username, role, is_emergency_owner)
         VALUES ($1, $2, 'OWNER', false)`,
        phone(),
        username('dup'),
      ),
    ).rejects.toThrow(/23505|duplicate key|already exists/iu);

    await expect(
      privileged.$executeRawUnsafe(
        `INSERT INTO users (phone, username, role, is_emergency_owner)
         VALUES ($1, $2, 'OWNER', true)`,
        phone(),
        username('dup'),
      ),
    ).rejects.toThrow(/23505|duplicate key|already exists/iu);
  });

  it('reports the third seat as Prisma P2002', async () => {
    const attempt = privileged.user.create({
      data: {
        phone: phone(),
        username: username('dup'),
        role: 'OWNER',
        isEmergencyOwner: false,
      },
    });

    await expect(attempt).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    await expect(attempt).rejects.toMatchObject({ code: 'P2002' });
  });

  it('refuses to delete an owner row', async () => {
    const primary = await ensureSeat('primary');

    await expect(
      privileged.$executeRawUnsafe(`DELETE FROM users WHERE id = $1::uuid`, primary),
    ).rejects.toThrow(/cannot be deleted/u);
  });

  it('refuses to move a seat or to demote an owner', async () => {
    const emergency = await ensureSeat('emergency');

    await expect(
      privileged.$executeRawUnsafe(
        `UPDATE users SET is_emergency_owner = false WHERE id = $1::uuid`,
        emergency,
      ),
    ).rejects.toThrow(/seat cannot be moved/u);

    await expect(
      privileged.$executeRawUnsafe(
        `UPDATE users SET role = 'ADMIN' WHERE id = $1::uuid`,
        emergency,
      ),
    ).rejects.toThrow(/cannot be demoted/u);
  });

  it('leaves an ordinary update of an owner row possible', async () => {
    const primary = await ensureSeat('primary');

    await expect(
      privileged.$executeRawUnsafe(
        `UPDATE users SET status = 'ACTIVE' WHERE id = $1::uuid`,
        primary,
      ),
    ).resolves.toBe(1);
  });
});
