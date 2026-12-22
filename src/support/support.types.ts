/**
 * The shapes the support module reads and writes.
 *
 * Nothing here carries a file name, a URL or a staff member's identity: a
 * conversation is a subject, plain sentences, and - at most - an encrypted
 * screenshot.
 */

/** A thread is open until staff close it; a closed one never reopens. */
export type SupportThreadStatus = 'OPEN' | 'CLOSED';

/** The two formats the ingest pipeline produces and the table accepts. */
/**
 * The stored type of one attachment. The detector decides it from the bytes
 * (`SUPPORT_FILE_TYPES`), so a renamed file can never change how it is served.
 */
export type SupportContentType =
  'image/jpeg' | 'image/png' | 'application/pdf' | 'application/zip' | 'text/plain';

/** One stored conversation. */
export interface SupportThreadRecord {
  readonly id: string;
  readonly ownerUserId: string;
  readonly subject: string;
  readonly status: SupportThreadStatus;
  /** Set once, by the first staff member who opened the thread. */
  readonly claimedByUserId: string | null;
  readonly claimedAt: Date | null;
  readonly createdAt: Date;
  readonly lastMessageAt: Date;
  readonly closedAt: Date | null;
  readonly closedByUserId: string | null;
}

/** One stored message. Append-only: there is no update or delete path. */
export interface SupportMessageRecord {
  readonly id: string;
  readonly threadId: string;
  readonly authorUserId: string;
  readonly authorRole: string;
  readonly body: string;
  readonly createdAt: Date;
}

/** One stored attachment, envelope included; the blob itself never travels. */
export interface SupportAttachmentRecord {
  readonly id: string;
  readonly threadId: string;
  readonly messageId: string;
  readonly uploadedByUserId: string;
  readonly objectKey: string;
  readonly contentType: SupportContentType;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly keyId: string;
  readonly wrappedDek: Buffer;
  readonly iv: Buffer;
  readonly authTag: Buffer;
  readonly status: 'ACTIVE' | 'DELETED';
  readonly createdAt: Date;
  readonly deletedAt: Date | null;
}
