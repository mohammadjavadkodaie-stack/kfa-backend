import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/guards/auth.guard';
import { Role } from '../auth/roles';
import type { LiveStreamState } from './live.repository';
import type { LiveService } from './live.service';
import { AdminLiveController } from './admin-live.controller';

const ID = 'dQw4w9WgXcQ';
const STATE: LiveStreamState = {
  enabled: true,
  videoId: ID,
  updatedAt: new Date('2026-05-01T10:00:00.000Z'),
};

function build() {
  const adminState = jest.fn().mockResolvedValue(STATE);
  const update = jest.fn().mockResolvedValue(STATE);
  const controller = new AdminLiveController({ adminState, update } as unknown as LiveService);

  return { controller, adminState, update };
}

function request(auth?: { userId: string; role: Role }): AuthenticatedRequest {
  return { auth, ip: '203.0.113.5', id: 'req-7' } as unknown as AuthenticatedRequest;
}

describe('AdminLiveController', () => {
  it('reads the current state', async () => {
    const x = build();

    await expect(x.controller.read()).resolves.toBe(STATE);
    expect(x.adminState).toHaveBeenCalledTimes(1);
  });

  it('switches with the caller as the actor and the request facts for the audit', async () => {
    const x = build();

    await expect(
      x.controller.update(
        { enabled: true, videoId: `https://youtu.be/${ID}` },
        request({ userId: '11111111-1111-4111-8111-111111111111', role: Role.ADMIN }),
      ),
    ).resolves.toBe(STATE);

    expect(x.update).toHaveBeenCalledWith(
      { enabled: true, videoId: ID },
      { id: '11111111-1111-4111-8111-111111111111', role: Role.ADMIN },
      { requestId: 'req-7', ip: '203.0.113.5' },
    );
  });

  it('refuses a body the wire gate does not accept', async () => {
    const x = build();
    const actor = request({ userId: '11111111-1111-4111-8111-111111111111', role: Role.OWNER });

    await expect(
      x.controller.update({ enabled: true, videoId: null }, actor),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(x.update).not.toHaveBeenCalled();
  });

  it('refuses when the guard left no principal behind', async () => {
    const x = build();

    await expect(
      x.controller.update({ enabled: false, videoId: ID }, request()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(x.update).not.toHaveBeenCalled();
  });
});
