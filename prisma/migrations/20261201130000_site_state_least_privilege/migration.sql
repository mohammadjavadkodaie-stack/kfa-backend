-- Stage 12-4b: least-privilege grants for public.site_state.
--
-- These grants deliberately do NOT live in 20261201120000_site_lock/migration.sql.
-- That migration is already applied, and editing an applied migration changes its
-- checksum, which makes `prisma migrate deploy` fail on every environment that
-- ran it. So the applied file stays byte-identical and the grants live here.
--
-- The runtime role reads the single row and flips the switch, and nothing else:
-- no INSERT (the row is seeded by the previous migration), no DELETE and no
-- TRUNCATE - a lock is not a client-managed row. `id` never moves, so the UPDATE
-- is column-level and covers only the switch and its two stamps.
--
-- The block is guarded on the runtime role existing, so it also applies where
-- kfa_app is created later; db/roles.sql applies the same grants, so either
-- execution order is safe.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'kfa_app') THEN
        EXECUTE 'REVOKE ALL ON TABLE public.site_state FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT SELECT ON TABLE public.site_state TO kfa_app';
        EXECUTE 'GRANT UPDATE (locked, locked_at, updated_at) ON TABLE public.site_state TO kfa_app';
    END IF;
END
$$;
