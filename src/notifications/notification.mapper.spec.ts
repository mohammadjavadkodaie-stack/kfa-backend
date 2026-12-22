import { toNotificationView } from './notification.mapper';
import type { NotificationRecord } from './notification.repository';

const BASE = {
  id: '11111111-1111-4111-8111-111111111111',
  params: {},
  createdAt: new Date('2026-12-05T10:00:00.000Z'),
  readAt: null,
} as const;

function record(
  kind: NotificationRecord['kind'],
  params: Record<string, unknown> = {},
): NotificationRecord {
  return { ...BASE, kind, params } as NotificationRecord;
}

describe('notification mapper', () => {
  it('renders both support kinds with no params at all', () => {
    for (const kind of ['support_thread_opened', 'support_reply'] as const) {
      expect(toNotificationView(record(kind))).toEqual({
        id: BASE.id,
        type: kind,
        createdAt: '2026-12-05T10:00:00.000Z',
        read: false,
      });
    }
  });

  it('renders every owner action the producers can write', () => {
    for (const action of [
      'admin_granted',
      'admin_revoked',
      'totp_reset',
      'billing_price_changed',
      'owner_signed_in',
      'owner_seat_changed',
      'site_lock_changed',
    ]) {
      expect(toNotificationView(record('owner_sensitive_action', { action }))?.ownerAction).toEqual(
        {
          action,
        },
      );
    }
  });

  it('drops an owner notice with an action the catalog does not know', () => {
    expect(
      toNotificationView(record('owner_sensitive_action', { action: 'root.shell' })),
    ).toBeNull();
  });

  it('drops an upload notice whose status is not a known value', () => {
    expect(toNotificationView(record('upload_status', { status: 'archived' }))).toBeNull();
  });
});
