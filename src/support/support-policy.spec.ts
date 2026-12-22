import { Role } from '../auth/roles';
import {
  canCloseThread,
  canReadThread,
  canReplyToThread,
  isHeldByAnother,
  isOwnershipRead,
  type SupportViewer,
} from './support-policy';
import type { SupportThreadRecord } from './support.types';

const CALLER: SupportViewer = { id: 'owner-user', role: Role.USER };
const OTHER_CALLER: SupportViewer = { id: 'other-user', role: Role.ATHLETE };
const ADMIN: SupportViewer = { id: 'admin-a', role: Role.ADMIN };
const OTHER_ADMIN: SupportViewer = { id: 'admin-b', role: Role.ADMIN };
const OWNER: SupportViewer = { id: 'owner-account', role: Role.OWNER };

function thread(overrides: Partial<SupportThreadRecord> = {}): SupportThreadRecord {
  return {
    id: 'thread-1',
    ownerUserId: CALLER.id,
    subject: 'A question',
    status: 'OPEN',
    claimedByUserId: null,
    claimedAt: null,
    createdAt: new Date(0),
    lastMessageAt: new Date(0),
    closedAt: null,
    closedByUserId: null,
    ...overrides,
  };
}

describe('support access policy', () => {
  it('lets the caller read their own thread and nobody else do so without a staff role', () => {
    expect(canReadThread(CALLER, thread())).toBe(true);
    expect(canReadThread(OTHER_CALLER, thread())).toBe(false);
  });

  it('lets every staff account read a closed thread as well', () => {
    const closed = thread({ status: 'CLOSED', closedAt: new Date(1), closedByUserId: ADMIN.id });

    expect(canReadThread(ADMIN, closed)).toBe(true);
    expect(canReadThread(OWNER, closed)).toBe(true);
  });

  it('counts only an owner reading somebody else as a supervision read', () => {
    expect(isOwnershipRead(OWNER, thread())).toBe(true);
    expect(isOwnershipRead(ADMIN, thread())).toBe(false);
    expect(isOwnershipRead(CALLER, thread())).toBe(false);
    // An owner reading a thread they opened themselves is just a caller.
    expect(isOwnershipRead({ id: CALLER.id, role: Role.OWNER }, thread())).toBe(false);
  });

  it('lets the caller answer in their open thread', () => {
    expect(canReplyToThread(CALLER, thread())).toBe(true);
    expect(canReplyToThread(OTHER_CALLER, thread())).toBe(false);
  });

  it('lets the claimant and either owner answer, but not another admin', () => {
    const claimed = thread({ claimedByUserId: ADMIN.id, claimedAt: new Date(1) });

    expect(canReplyToThread(ADMIN, claimed)).toBe(true);
    expect(canReplyToThread(OWNER, claimed)).toBe(true);
    expect(canReplyToThread(OTHER_ADMIN, claimed)).toBe(false);
  });

  it('refuses every answer once the thread is closed', () => {
    const closed = thread({
      status: 'CLOSED',
      claimedByUserId: ADMIN.id,
      claimedAt: new Date(1),
      closedAt: new Date(2),
      closedByUserId: ADMIN.id,
    });

    for (const viewer of [CALLER, ADMIN, OWNER]) {
      expect(canReplyToThread(viewer, closed)).toBe(false);
      expect(canCloseThread(viewer, closed)).toBe(false);
    }
  });

  it('lets the claimant close, refuses another admin and the caller', () => {
    const claimed = thread({ claimedByUserId: ADMIN.id, claimedAt: new Date(1) });

    expect(canCloseThread(ADMIN, claimed)).toBe(true);
    expect(canCloseThread(OWNER, claimed)).toBe(true);
    expect(canCloseThread(OTHER_ADMIN, claimed)).toBe(false);
    expect(canCloseThread(CALLER, claimed)).toBe(false);
  });

  it('reports a thread held by somebody else, and never by the viewer', () => {
    const claimed = thread({ claimedByUserId: ADMIN.id, claimedAt: new Date(1) });

    expect(isHeldByAnother(OTHER_ADMIN, claimed)).toBe(true);
    expect(isHeldByAnother(ADMIN, claimed)).toBe(false);
    expect(isHeldByAnother(OTHER_ADMIN, thread())).toBe(false);
  });
});
