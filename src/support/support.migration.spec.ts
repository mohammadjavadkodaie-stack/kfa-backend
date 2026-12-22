import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATION_PATH = join(
  __dirname,
  '..',
  '..',
  'prisma',
  'migrations',
  '20261205120000_support_chat',
  'migration.sql',
);

const ROLES_PATH = join(__dirname, '..', '..', 'db', 'roles.sql');

/** Everything from here on is the support block of db/roles.sql. */
const ROLES_BLOCK_MARKER = '-- support_threads, support_messages, support_attachments (stage 16)';
const ROLES_BLOCK_END = '-- athlete_videos, video_likes,';

/** SQL with `--` prose removed: only executable statements are left. */
function withoutComments(sql: string): string {
  return sql
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n');
}

/** `GRANT <privileges> ON TABLE public.<table> TO kfa_app';` inside an EXECUTE. */
function tablePrivileges(sql: string, table: string): string[] {
  const pattern = new RegExp(
    `GRANT\\s+([^();]*?)\\s+ON\\s+TABLE\\s+public\\.${table}\\s+TO\\s+kfa_app'?;`,
    'gu',
  );

  return [...withoutComments(sql).matchAll(pattern)].map((match) => (match[1] ?? '').trim());
}

/** `GRANT UPDATE (<columns>) ON TABLE public.<table> TO kfa_app';` */
function updatedColumns(sql: string, table: string): string[] {
  const pattern = new RegExp(
    `GRANT\\s+UPDATE\\s*\\(([^)]*)\\)\\s+ON\\s+TABLE\\s+public\\.${table}\\s+TO\\s+kfa_app'?;`,
    'gu',
  );

  return [...withoutComments(sql).matchAll(pattern)].flatMap((match) =>
    (match[1] ?? '').split(',').map((column) => column.trim()),
  );
}

describe('support chat migration text', () => {
  const sql = readFileSync(MIGRATION_PATH, 'utf8');

  it('is UTF-8 without a BOM, as Prisma writes it', () => {
    const bytes = readFileSync(MIGRATION_PATH);

    expect(bytes[0]).not.toBe(0xef);
    expect(bytes.subarray(0, 3).toString('utf8')).toBe('-- ');
  });

  it('creates the three tables and the two enums', () => {
    for (const statement of [
      'CREATE TYPE "SupportThreadStatus" AS ENUM',
      'CREATE TYPE "SupportAttachmentStatus" AS ENUM',
      'CREATE TABLE "support_threads"',
      'CREATE TABLE "support_messages"',
      'CREATE TABLE "support_attachments"',
    ]) {
      expect(sql).toContain(statement);
    }
  });

  it('guards the claim and the close with a trigger', () => {
    expect(sql).toContain('kfa_support_thread_guard');
    expect(sql).toContain('support claim cannot move or be released');
    expect(sql).toContain('closed support thread cannot be reopened');
    expect(sql).toContain('support thread owner cannot change');
    expect(sql).toContain('BEFORE UPDATE ON "support_threads"');
  });

  it('refuses an inconsistent row before it can exist', () => {
    for (const check of [
      'support_threads_subject_length_check',
      'support_threads_subject_plain_check',
      'support_threads_claim_pair_check',
      'support_threads_closed_pair_check',
      'support_threads_closed_by_check',
      'support_messages_body_length_check',
      'support_attachments_content_type_known_check',
      'support_attachments_sha256_format_check',
      'support_attachments_iv_length_check',
      'support_attachments_auth_tag_length_check',
    ]) {
      expect(sql).toContain(check);
    }
  });

  it('grants the runtime role read, append and only the moving columns', () => {
    expect(tablePrivileges(sql, 'support_threads')).toEqual(['SELECT, INSERT']);
    expect(tablePrivileges(sql, 'support_messages')).toEqual(['SELECT, INSERT']);
    expect(tablePrivileges(sql, 'support_attachments')).toEqual(['SELECT, INSERT']);
    expect(updatedColumns(sql, 'support_threads')).toEqual([
      'status',
      'claimed_by_user_id',
      'claimed_at',
      'last_message_at',
      'closed_at',
      'closed_by_user_id',
    ]);
    expect(updatedColumns(sql, 'support_attachments')).toEqual(['status', 'deleted_at']);
    expect(updatedColumns(sql, 'support_messages')).toEqual([]);
  });

  it('never grants a delete or a truncate', () => {
    const executable = withoutComments(sql);

    expect(executable).not.toMatch(/\bTRUNCATE\b/iu);
    expect(executable).not.toMatch(/GRANT[^;]*\bDELETE\b/iu);
    expect(updatedColumns(sql, 'support_threads')).not.toContain('owner_user_id');
    expect(updatedColumns(sql, 'support_threads')).not.toContain('subject');
  });

  it('applies the same privileges from db/roles.sql', () => {
    const roles = readFileSync(ROLES_PATH, 'utf8');
    const start = roles.indexOf(ROLES_BLOCK_MARKER);
    const end = roles.indexOf(ROLES_BLOCK_END);
    const block = roles.slice(start, end < 0 ? undefined : end);

    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(tablePrivileges(block, 'support_threads')).toEqual(['SELECT, INSERT']);
    expect(tablePrivileges(block, 'support_messages')).toEqual(['SELECT, INSERT']);
    expect(tablePrivileges(block, 'support_attachments')).toEqual(['SELECT, INSERT']);
    expect(updatedColumns(block, 'support_threads')).toEqual([
      'status',
      'claimed_by_user_id',
      'claimed_at',
      'last_message_at',
      'closed_at',
      'closed_by_user_id',
    ]);
    expect(block).not.toMatch(/GRANT[^;]*\bDELETE\b/iu);
  });
});
