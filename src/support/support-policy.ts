import { Role, isStaffRole } from '../auth/roles';
import type { SupportThreadRecord } from './support.types';

/**
 * Who may read a conversation, answer it and close it.
 *
 * The rules are small on purpose, and the route layer only ever asks these
 * functions - a second copy of the logic in a controller is how a chat feature
 * leaks one caller's conversation to another.
 *
 * - the caller who opened a thread, and every staff account, may read it;
 * - a closed thread stays readable (that is what "both owners see everything"
 *   means) but nobody may answer it any more;
 * - the staff member who claimed it, and either owner, may answer and close it;
 *   another admin can read and see who holds it, but cannot take it over, which
 *   is exactly the "no hand-off, no release" rule;
 * - an owner reads every thread, and every such read is written to the trail.
 */

export interface SupportViewer {
  readonly id: string;
  readonly role: Role | string;
}

function isOwner(viewer: SupportViewer): boolean {
  return viewer.role === Role.OWNER;
}

/** The caller who owns the conversation. */
export function isThreadOwner(viewer: SupportViewer, thread: SupportThreadRecord): boolean {
  return viewer.id === thread.ownerUserId;
}

/** Every staff account may read, including owners and closed threads. */
export function canReadThread(viewer: SupportViewer, thread: SupportThreadRecord): boolean {
  return isThreadOwner(viewer, thread) || isStaffRole(viewer.role as Role);
}

/** Only an owner's read is a supervision act worth its own audit row. */
export function isOwnershipRead(viewer: SupportViewer, thread: SupportThreadRecord): boolean {
  return isOwner(viewer) && !isThreadOwner(viewer, thread);
}

/**
 * A reply needs an open thread and the right to speak in it: the caller in their
 * own thread, the claimant in a staff thread, an owner anywhere.
 */
export function canReplyToThread(viewer: SupportViewer, thread: SupportThreadRecord): boolean {
  if (thread.status !== 'OPEN') return false;

  if (isThreadOwner(viewer, thread)) return true;

  if (!isStaffRole(viewer.role as Role)) return false;

  return isOwner(viewer) || thread.claimedByUserId === viewer.id;
}

/** A close follows the same rule as a reply, and is final. */
export function canCloseThread(viewer: SupportViewer, thread: SupportThreadRecord): boolean {
  if (thread.status !== 'OPEN') return false;

  if (!isStaffRole(viewer.role as Role)) return false;

  return isOwner(viewer) || thread.claimedByUserId === viewer.id;
}

/** True when the thread is held by somebody else, so the panel can say so. */
export function isHeldByAnother(viewer: SupportViewer, thread: SupportThreadRecord): boolean {
  return thread.claimedByUserId !== null && thread.claimedByUserId !== viewer.id;
}
