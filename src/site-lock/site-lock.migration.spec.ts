import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SITE_LOCK_MIGRATION_PATH = join(
  __dirname,
  '..',
  '..',
  'prisma',
  'migrations',
  '20261201120000_site_lock',
  'migration.sql',
);

/** Least-privilege grants, in their own migration so the applied one stays frozen. */
const GRANTS_MIGRATION_PATH = join(
  __dirname,
  '..',
  '..',
  'prisma',
  'migrations',
  '20261201130000_site_state_least_privilege',
  'migration.sql',
);

const ROLES_PATH = join(__dirname, '..', '..', 'db', 'roles.sql');

/** Everything from here on is the site_state block of db/roles.sql. */
const ROLES_BLOCK_MARKER = '-- site_state (stage 12.4b)';

const UPDATE_COLUMNS = ['locked', 'locked_at', 'updated_at'] as const;

/**
 * The statements sit inside `EXECUTE '...';`, so the closing quote is part of
 * the pattern. Comments are stripped before matching, so prose that mentions a
 * privilege can never be read as one.
 */
const TABLE_GRANT = /GRANT\s+([^();]*?)\s+ON\s+TABLE\s+public\.site_state\s+TO\s+kfa_app'?;/g;

/** Column-level grant: `GRANT UPDATE (locked, ...) ON TABLE ... TO kfa_app;` */
const COLUMN_GRANT =
  /GRANT\s+UPDATE\s*\(([^)]*)\)\s+ON\s+TABLE\s+public\.site_state\s+TO\s+kfa_app'?;/g;

/** SQL with `--` prose removed: only executable statements are left. */
function withoutComments(sql: string): string {
  return sql
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n');
}

function tablePrivileges(sql: string): string[] {
  return [...withoutComments(sql).matchAll(TABLE_GRANT)].map((match) => (match[1] ?? '').trim());
}

function updatedColumns(sql: string): string[] {
  return [...withoutComments(sql).matchAll(COLUMN_GRANT)].flatMap((match) =>
    (match[1] ?? '').split(',').map((column) => column.trim()),
  );
}

describe('site_state migration text', () => {
  it('is UTF-8 without a BOM, as Prisma writes it', () => {
    for (const path of [SITE_LOCK_MIGRATION_PATH, GRANTS_MIGRATION_PATH]) {
      const bytes = readFileSync(path);

      expect(bytes[0]).not.toBe(0xef);
      expect(bytes.subarray(0, 3).toString('utf8')).toBe('-- ');
    }
  });

  it('creates the one-row table', () => {
    const sql = readFileSync(SITE_LOCK_MIGRATION_PATH, 'utf8');

    expect(sql).toContain('CREATE TABLE "site_state"');
    expect(sql).toContain('"locked" BOOLEAN NOT NULL DEFAULT false');
    expect(sql).toContain('"locked_at" TIMESTAMPTZ(6)');
    expect(sql).toContain('"updated_at" TIMESTAMPTZ(6) NOT NULL');
    expect(sql).toContain('PRIMARY KEY ("id")');
  });

  it('enforces the singleton and seeds the row the app may not insert', () => {
    const sql = readFileSync(SITE_LOCK_MIGRATION_PATH, 'utf8');

    expect(sql).toContain('CHECK (id = 1)');
    expect(sql).toContain(
      'INSERT INTO site_state (id, locked, updated_at) VALUES (1, false, now())',
    );
  });

  it('grants the app its privileges only where the runtime role exists', () => {
    const sql = withoutComments(readFileSync(GRANTS_MIGRATION_PATH, 'utf8'));

    expect(sql).toContain(
      "IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'kfa_app') THEN",
    );
    expect(sql).toContain('REVOKE ALL ON TABLE public.site_state FROM PUBLIC, kfa_app');
  });

  it('grants SELECT on the table and UPDATE on exactly the three moving columns', () => {
    const sql = readFileSync(GRANTS_MIGRATION_PATH, 'utf8');

    expect(tablePrivileges(sql)).toEqual(['SELECT']);
    expect(updatedColumns(sql)).toEqual([...UPDATE_COLUMNS]);
  });

  it('grants no INSERT, DELETE or TRUNCATE, and UPDATE never reaches id', () => {
    const sql = withoutComments(readFileSync(GRANTS_MIGRATION_PATH, 'utf8'));

    expect(sql).not.toMatch(/\bTRUNCATE\b/i);
    expect(sql).not.toMatch(/GRANT[^;]*\b(INSERT|DELETE)\b/i);
    expect(updatedColumns(sql)).not.toContain('id');
  });

  it('leaves the applied site_lock migration free of grants', () => {
    const sql = withoutComments(readFileSync(SITE_LOCK_MIGRATION_PATH, 'utf8'));

    expect(sql).not.toMatch(/\bGRANT\b/);
    expect(sql).not.toMatch(/\bREVOKE\b/);
  });
});

describe('db/roles.sql site_state block', () => {
  const roles = readFileSync(ROLES_PATH, 'utf8');
  const block = roles.slice(roles.indexOf(ROLES_BLOCK_MARKER));

  it('keeps the block that states the migration applies the same grants', () => {
    expect(roles).toContain(ROLES_BLOCK_MARKER);
    expect(block).toContain('The migration');
    expect(block).toContain('applies the same grants');
  });

  it('applies the same privileges as the migration', () => {
    const sql = withoutComments(block);

    expect(tablePrivileges(sql)).toEqual(['SELECT']);
    expect(updatedColumns(sql)).toEqual([...UPDATE_COLUMNS]);
    expect(sql).not.toMatch(/\bTRUNCATE\b/i);
    expect(sql).not.toMatch(/GRANT[^;]*\b(INSERT|DELETE)\b/i);
    expect(updatedColumns(sql)).not.toContain('id');
  });
});
