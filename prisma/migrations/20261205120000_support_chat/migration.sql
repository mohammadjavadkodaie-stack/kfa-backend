-- Stage 16: support chat.
--
-- Three tables and one trigger carry the whole contract of the feature:
--
--   1. a thread is opened once and belongs to one caller;
--   2. the first staff member who opens it claims it - the claim can never move,
--      never expire and never be released, and a closed thread never reopens;
--   3. a sent message is immutable: the runtime role may only read and append;
--   4. an attachment is an encrypted blob with an opaque object key and the
--      same AES-256-GCM geometry the identity documents already use, and only
--      the two formats the ingest pipeline sanitizes are accepted.
--
-- The runtime role never gets DELETE on any of the three tables: the 12-month
-- retention step runs with the migrator credentials (see
-- src/scripts/support-retention.ts), so a request cannot erase a conversation.

CREATE TYPE "SupportThreadStatus" AS ENUM ('OPEN', 'CLOSED');

CREATE TYPE "SupportAttachmentStatus" AS ENUM ('ACTIVE', 'DELETED');

CREATE TABLE "support_threads" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "owner_user_id" UUID NOT NULL,
    "subject" VARCHAR(120) NOT NULL,
    "status" "SupportThreadStatus" NOT NULL DEFAULT 'OPEN',
    "claimed_by_user_id" UUID,
    "claimed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "last_message_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "closed_at" TIMESTAMPTZ(6),
    "closed_by_user_id" UUID,
    CONSTRAINT "support_threads_pkey" PRIMARY KEY ("id"),
    -- A readable subject, never a blank one and never a wall of text.
    CONSTRAINT "support_threads_subject_length_check"
        CHECK (char_length("subject") BETWEEN 3 AND 120),
    -- A subject is one line of plain text: no CR, no LF. (A NUL byte cannot be
    -- stored in a PostgreSQL text value at all, so there is nothing to check.)
    CONSTRAINT "support_threads_subject_plain_check"
        CHECK (
            position(chr(10) in "subject") = 0
            AND position(chr(13) in "subject") = 0
        ),
    -- The two halves of a claim are written together or not at all.
    CONSTRAINT "support_threads_claim_pair_check"
        CHECK (("claimed_by_user_id" IS NULL) = ("claimed_at" IS NULL)),
    -- A close carries its stamp and its actor, and nothing else closes a thread.
    CONSTRAINT "support_threads_closed_pair_check"
        CHECK (("status" = 'CLOSED') = ("closed_at" IS NOT NULL)),
    CONSTRAINT "support_threads_closed_by_check"
        CHECK (("closed_by_user_id" IS NULL) = ("closed_at" IS NULL)),
    -- The caller's own data: closing the account removes the conversation.
    CONSTRAINT "support_threads_owner_user_id_fkey"
        FOREIGN KEY ("owner_user_id") REFERENCES "users"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "support_messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "thread_id" UUID NOT NULL,
    "author_user_id" UUID NOT NULL,
    "author_role" "Role" NOT NULL,
    "body" VARCHAR(4000) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "support_messages_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "support_messages_body_length_check"
        CHECK (char_length("body") BETWEEN 1 AND 4000),
    CONSTRAINT "support_messages_thread_id_fkey"
        FOREIGN KEY ("thread_id") REFERENCES "support_threads"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    -- Attribution of an author who still exists; a deleted account keeps its
    -- messages until the retention step decides what happens to the thread.
    CONSTRAINT "support_messages_author_user_id_fkey"
        FOREIGN KEY ("author_user_id") REFERENCES "users"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "support_attachments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "thread_id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "uploaded_by_user_id" UUID NOT NULL,
    -- randomUUID() from createObjectKey(): no user id, name or extension.
    "object_key" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "key_id" TEXT NOT NULL,
    "wrapped_dek" BYTEA NOT NULL,
    "iv" BYTEA NOT NULL,
    "auth_tag" BYTEA NOT NULL,
    "status" "SupportAttachmentStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "deleted_at" TIMESTAMPTZ(6),
    CONSTRAINT "support_attachments_pkey" PRIMARY KEY ("id"),
    -- The ingest pipeline produces these two and nothing else.
    CONSTRAINT "support_attachments_content_type_known_check"
        CHECK ("content_type" IN ('image/jpeg', 'image/png')),
    CONSTRAINT "support_attachments_size_bytes_positive_check" CHECK ("size_bytes" > 0),
    CONSTRAINT "support_attachments_sha256_format_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "support_attachments_iv_length_check" CHECK (octet_length("iv") = 12),
    CONSTRAINT "support_attachments_auth_tag_length_check" CHECK (octet_length("auth_tag") = 16),
    CONSTRAINT "support_attachments_thread_id_fkey"
        FOREIGN KEY ("thread_id") REFERENCES "support_threads"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "support_attachments_message_id_fkey"
        FOREIGN KEY ("message_id") REFERENCES "support_messages"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "support_attachments_uploaded_by_user_id_fkey"
        FOREIGN KEY ("uploaded_by_user_id") REFERENCES "users"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "support_attachments_object_key_key" ON "support_attachments"("object_key");

-- The caller's list: own threads, newest activity first, completed by the id.
CREATE INDEX "support_threads_owner_user_id_last_message_at_id_idx"
    ON "support_threads"("owner_user_id", "last_message_at" DESC, "id" DESC);

-- The staff list: one status at a time, newest activity first.
CREATE INDEX "support_threads_status_last_message_at_id_idx"
    ON "support_threads"("status", "last_message_at" DESC, "id" DESC);

-- The retention step scans by age.
CREATE INDEX "support_threads_last_message_at_idx" ON "support_threads"("last_message_at");

-- One page of a conversation, newest first.
CREATE INDEX "support_messages_thread_id_created_at_id_idx"
    ON "support_messages"("thread_id", "created_at" DESC, "id" DESC);

CREATE INDEX "support_attachments_thread_id_created_at_idx"
    ON "support_attachments"("thread_id", "created_at");

CREATE INDEX "support_attachments_message_id_idx" ON "support_attachments"("message_id");

-- A claim is permanent and a closed thread stays closed, for every role. The
-- application already refuses both earlier; this is the second line of defence
-- for a bug or a manual psql session.
CREATE OR REPLACE FUNCTION public.kfa_support_thread_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $body$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;

    IF OLD."claimed_by_user_id" IS NOT NULL
        AND NEW."claimed_by_user_id" IS DISTINCT FROM OLD."claimed_by_user_id" THEN
        RAISE EXCEPTION 'support claim cannot move or be released'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF OLD."status" = 'CLOSED' AND NEW."status" IS DISTINCT FROM 'CLOSED' THEN
        RAISE EXCEPTION 'closed support thread cannot be reopened'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF OLD."owner_user_id" IS DISTINCT FROM NEW."owner_user_id" THEN
        RAISE EXCEPTION 'support thread owner cannot change'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    RETURN NEW;
END;
$body$;

DROP TRIGGER IF EXISTS "support_threads_claim_guard" ON "support_threads";
CREATE TRIGGER "support_threads_claim_guard"
    BEFORE UPDATE ON "support_threads"
    FOR EACH ROW EXECUTE FUNCTION public.kfa_support_thread_guard();

-- Least privilege for the runtime role: read and append messages, move only the
-- claim/activity/close columns of a thread, and retire an attachment by status.
-- No DELETE anywhere - the retention step owns that and runs as the migrator.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'kfa_app') THEN
        EXECUTE 'REVOKE ALL ON TABLE public.support_threads, public.support_messages, public.support_attachments FROM kfa_app';
        EXECUTE 'GRANT SELECT, INSERT ON TABLE public.support_threads TO kfa_app';
        EXECUTE 'GRANT UPDATE (status, claimed_by_user_id, claimed_at, last_message_at, closed_at, closed_by_user_id) ON TABLE public.support_threads TO kfa_app';
        EXECUTE 'GRANT SELECT, INSERT ON TABLE public.support_messages TO kfa_app';
        EXECUTE 'GRANT SELECT, INSERT ON TABLE public.support_attachments TO kfa_app';
        EXECUTE 'GRANT UPDATE (status, deleted_at) ON TABLE public.support_attachments TO kfa_app';
    END IF;
END
$$;