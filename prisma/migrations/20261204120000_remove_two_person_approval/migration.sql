-- Stage 14: the two-person approval queue is gone.
--
-- Every sensitive action (grant/revoke admin, price change, second-factor reset)
-- now runs directly for the caller who proved a fresh second factor, is written to
-- the append-only audit chain, and notifies the owners. Nothing waits for a second
-- person any more, so the queue must never be able to execute anything.
--
-- Three guarantees live here and nowhere else:
--   1. an owner-notification kind for the sensitive-action notice;
--   2. every row that was still PENDING is cancelled - it is never executed, and
--      the application has no code path left that could execute it;
--   3. the runtime role keeps SELECT on the table and loses every write, so a
--      resurrection cannot happen even through a future bug.

-- 1. A sensitive action another account performed, told to the owners only.
ALTER TYPE "NotificationKind" ADD VALUE IF NOT EXISTS 'owner_sensitive_action';

-- 2. Cancel what is still waiting. The status column is free text, so the value
--    is written as-is; EXECUTED rows are history and are left untouched.
UPDATE "pending_approvals"
SET "status" = 'CANCELLED'
WHERE "status" = 'PENDING';

-- 3. Least privilege: history may be read, never extended. Guarded so the
--    migration also runs on a database whose runtime role is not created yet.
DO $freeze$
BEGIN
    IF to_regclass('public.pending_approvals') IS NOT NULL
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kfa_app') THEN
        EXECUTE 'REVOKE ALL ON TABLE public.pending_approvals FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT SELECT ON TABLE public.pending_approvals TO kfa_app';
    END IF;
END
$freeze$;