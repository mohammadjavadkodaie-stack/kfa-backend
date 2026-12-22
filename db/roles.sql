-- KFA least-privilege database roles (stage 1).
--
-- NOT executed by the application. Run once as a superuser (or a role with
-- CREATEROLE + schema ownership), connected to the target database:
--
--   psql -d kfa -U postgres -f db/roles.sql
--
-- Replace every <SET-STRONG-PASSWORD> placeholder before running, or prefer
-- psql's `\password kfa_app` / `\password kfa_migrator` so the secret never
-- lands in shell history or in this file. Never commit real credentials.
--
-- Roles:
--   kfa_migrator - owns schema objects, runs DDL/migrations only.
--   kfa_app      - runtime role: no DDL, no ownership, SELECT/INSERT-only on
--                  audit_log, normal CRUD on future application tables.
--
-- This file is idempotent except for the two CREATE ROLE statements: if the
-- roles already exist, skip/replace them with ALTER ROLE ... PASSWORD.

CREATE ROLE kfa_migrator WITH LOGIN PASSWORD '<SET-STRONG-PASSWORD>'
    NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;

CREATE ROLE kfa_app WITH LOGIN PASSWORD '<SET-STRONG-PASSWORD>'
    NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;

-- Database-level lockdown: PUBLIC loses CONNECT/TEMP, only the two roles stay.
DO $$
BEGIN
    EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
    EXECUTE format('REVOKE ALL ON DATABASE %I FROM kfa_app, kfa_migrator', current_database());
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO kfa_app, kfa_migrator', current_database());
END
$$;

-- Schema ownership: only the migration role may create/alter/drop objects.
ALTER SCHEMA public OWNER TO kfa_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO kfa_app;

-- audit_log remains the only append-only table.
-- Future tables/sequences created by kfa_migrator: normal CRUD for the app.
ALTER DEFAULT PRIVILEGES FOR ROLE kfa_migrator IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO kfa_app;
ALTER DEFAULT PRIVILEGES FOR ROLE kfa_migrator IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO kfa_app;

-- Tables that already exist must not be reachable through PUBLIC.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC;

-- audit_log is the exception to the default privileges: SELECT + INSERT only.
-- (The migration also applies this, so either execution order is safe.)
DO $$
BEGIN
    IF to_regclass('public.audit_log') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON TABLE public.audit_log FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT SELECT, INSERT ON TABLE public.audit_log TO kfa_app';
    END IF;
END
$$;

-- notifications: the runtime role reads its own rows and appends new ones, and
-- may only ever stamp read_at. No DELETE - a notification is not a
-- client-managed row; a purge path, if wanted, is a later feature. The
-- migration applies the same grants (guarded on the role existing), so either
-- execution order is safe.
DO $$
BEGIN
    IF to_regclass('public.notifications') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON TABLE public.notifications FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT SELECT, INSERT ON TABLE public.notifications TO kfa_app';
        EXECUTE 'GRANT UPDATE ("read_at") ON TABLE public.notifications TO kfa_app';
    END IF;
END
$$;

-- profile_photos: the runtime role reads, inserts and stamps a review decision,
-- but never deletes a photo. The migration applies the same grants.
DO $$
BEGIN
    IF to_regclass('public.profile_photos') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON TABLE public.profile_photos FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT SELECT, INSERT, UPDATE ON TABLE public.profile_photos TO kfa_app';
    END IF;
END
$$;

-- Billing tables: read and write, never DELETE. Payment terms are frozen by a
-- trigger in the billing migration. The migration applies the same grants.
DO $$
BEGIN
    IF to_regclass('public.subscriptions') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON TABLE public.subscriptions, public.payments, public.webhook_events, public.billing_plans FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT SELECT, INSERT, UPDATE ON TABLE public.subscriptions, public.payments, public.webhook_events, public.billing_plans TO kfa_app';
    END IF;
END
$$;

-- photo_reports: append-only from the runtime role's point of view. A report is
-- evidence of a user's complaint, so the app may read and add rows but never
-- rewrite or delete one. The migration applies the same grants. profile_photos
-- still gets no DELETE (see the block above): a takedown only changes status.
DO $$
BEGIN
    IF to_regclass('public.photo_reports') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON TABLE public.photo_reports FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT SELECT, INSERT ON TABLE public.photo_reports TO kfa_app';
    END IF;
END
$$;

-- athlete_follows and photo_likes (stage 7c): read, add and withdraw only. A
-- follow and a like are never edited, so the runtime role gets no UPDATE, and
-- both rows are withdrawn by DELETE. The migration applies the same grants.
DO $$
BEGIN
    IF to_regclass('public.athlete_follows') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON TABLE public.athlete_follows, public.photo_likes FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT SELECT, INSERT, DELETE ON TABLE public.athlete_follows, public.photo_likes TO kfa_app';
    END IF;
END
$$;

-- competition_results and athlete_rankings (stage 8a): a staff member may add,
-- correct and withdraw a result, and the derived ranking rows are rewritten on
-- every recompute, so the runtime role needs full row CRUD on both. No client
-- route reaches either table directly; the guard stack is the gate. The points
-- 0..1000 CHECK lives in the migration. The migration applies the same grants.
DO $$
BEGIN
    IF to_regclass('public.competition_results') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON TABLE public.competition_results, public.athlete_rankings FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.competition_results, public.athlete_rankings TO kfa_app';
    END IF;
END
$$;

-- companies (stage 9a): read, add and correct only. A company is never removed
-- physically - a delete stamps `deleted_at`, and the unique slug index must keep
-- covering that retired row - so the runtime role gets no DELETE here. The
-- migration applies the same grants.
DO $$
BEGIN
    IF to_regclass('public.companies') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON TABLE public.companies FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT SELECT, INSERT, UPDATE ON TABLE public.companies TO kfa_app';
    END IF;
END
$$;

-- support_threads, support_messages, support_attachments (stage 16): the runtime
-- role reads and appends, moves only the claim/activity/close columns and
-- retires an attachment by status. It never gets DELETE: the 12-month retention
-- step runs with the migrator credentials. The migration applies the same
-- grants (guarded on the role existing), so either execution order is safe.
DO $$
BEGIN
    IF to_regclass('public.support_threads') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON TABLE public.support_threads, public.support_messages, public.support_attachments FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT SELECT, INSERT ON TABLE public.support_threads TO kfa_app';
        EXECUTE 'GRANT UPDATE (status, claimed_by_user_id, claimed_at, last_message_at, closed_at, closed_by_user_id) ON TABLE public.support_threads TO kfa_app';
        EXECUTE 'GRANT SELECT, INSERT ON TABLE public.support_messages TO kfa_app';
        EXECUTE 'GRANT SELECT, INSERT ON TABLE public.support_attachments TO kfa_app';
        EXECUTE 'GRANT UPDATE (status, deleted_at) ON TABLE public.support_attachments TO kfa_app';
    END IF;
END
$$;

-- athlete_videos, video_likes, video_views, video_comments, video_reports and
-- content_rules_acceptances (stage 17): the runtime role reads and appends, and
-- moves only the review/withdraw columns of a clip. It never deletes a clip - a
-- deletion is a stamp - and a report is append-only evidence. The migration
-- applies the same grants.
DO $$
BEGIN
    IF to_regclass('public.athlete_videos') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON TABLE public.athlete_videos, public.video_likes, public.video_views, public.video_comments, public.video_reports, public.content_rules_acceptances FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT SELECT, INSERT ON TABLE public.athlete_videos TO kfa_app';
        EXECUTE 'GRANT UPDATE (status, caption, view_count, public_key, public_size_bytes, poster_key, reviewed_at, reviewed_by_id, rejection_reason, deleted_at) ON TABLE public.athlete_videos TO kfa_app';
        EXECUTE 'GRANT SELECT, INSERT, DELETE ON TABLE public.video_likes TO kfa_app';
        EXECUTE 'GRANT SELECT, INSERT ON TABLE public.video_views TO kfa_app';
        EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.video_comments TO kfa_app';
        EXECUTE 'GRANT SELECT, INSERT ON TABLE public.video_reports TO kfa_app';
        EXECUTE 'GRANT SELECT, INSERT, UPDATE ON TABLE public.content_rules_acceptances TO kfa_app';
    END IF;
END
$$;

-- site_state (stage 12.4b): the one global site lock. The single row is inserted
-- by the migration, so the runtime role only ever reads it and flips `locked` -
-- no INSERT, no DELETE, no TRUNCATE - and `id` never moves, so the UPDATE is
-- column-level and covers only the switch and its two stamps. The migration
-- applies the same grants (guarded on the role existing), so either execution
-- order is safe.
DO $$
BEGIN
    IF to_regclass('public.site_state') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON TABLE public.site_state FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT SELECT ON TABLE public.site_state TO kfa_app';
        EXECUTE 'GRANT UPDATE (locked, locked_at, updated_at) ON TABLE public.site_state TO kfa_app';
    END IF;
END
$$;

-- pending_approvals (stage 14: two-person approval removed): the queue is history
-- only. Nothing in the application reads or writes it any more - every sensitive
-- action runs directly behind a fresh second factor and tells the owners - so the
-- runtime role keeps SELECT and loses every write. A queued row can therefore
-- never be created again, and an old one is never executed: the migration cancels
-- whatever was still pending.
DO $$
BEGIN
    IF to_regclass('public.pending_approvals') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON TABLE public.pending_approvals FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT SELECT ON TABLE public.pending_approvals TO kfa_app';
    END IF;
END
$$;
