-- Stage 17: athlete video clips, their comments, unique views, reports, and the
-- versioned content-rules acceptance.
--
-- Three rules shape the tables:
--
--   1. a clip is only public while its row says APPROVED; a takedown changes the
--      status and the public keys stay, so nothing has to be rebuilt;
--   2. a view is unique per opaque viewer key, a like is unique per account and a
--      report is unique per account, all enforced by the database;
--   3. the runtime role never deletes a clip - a deletion is a stamp - and never
--      rewrites a report.

CREATE TYPE "VideoStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'REMOVED');

CREATE TABLE "athlete_videos" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "athlete_profile_id" UUID NOT NULL,
    "caption" VARCHAR(1000),
    "status" "VideoStatus" NOT NULL DEFAULT 'PENDING',
    "duration_seconds" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "object_key" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "key_id" TEXT NOT NULL,
    "wrapped_dek" BYTEA NOT NULL,
    "iv" BYTEA NOT NULL,
    "auth_tag" BYTEA NOT NULL,
    "public_key" TEXT,
    "public_size_bytes" INTEGER,
    "poster_key" TEXT,
    "view_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "reviewed_at" TIMESTAMPTZ(6),
    "reviewed_by_id" UUID,
    "rejection_reason" VARCHAR(300),
    "deleted_at" TIMESTAMPTZ(6),
    CONSTRAINT "athlete_videos_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "athlete_videos_duration_check" CHECK ("duration_seconds" BETWEEN 1 AND 180),
    CONSTRAINT "athlete_videos_dimensions_check" CHECK (
        "width" BETWEEN 1 AND 4096 AND "height" BETWEEN 1 AND 4096
    ),
    CONSTRAINT "athlete_videos_content_type_known_check"
        CHECK ("content_type" IN ('video/mp4', 'video/webm')),
    CONSTRAINT "athlete_videos_size_bytes_positive_check" CHECK ("size_bytes" > 0),
    CONSTRAINT "athlete_videos_public_size_positive_check"
        CHECK ("public_size_bytes" IS NULL OR "public_size_bytes" > 0),
    CONSTRAINT "athlete_videos_sha256_format_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "athlete_videos_iv_length_check" CHECK (octet_length("iv") = 12),
    CONSTRAINT "athlete_videos_auth_tag_length_check" CHECK (octet_length("auth_tag") = 16),
    CONSTRAINT "athlete_videos_caption_length_check"
        CHECK ("caption" IS NULL OR char_length("caption") BETWEEN 1 AND 1000),
    CONSTRAINT "athlete_videos_view_count_check" CHECK ("view_count" >= 0),
    -- The re-encoded clip and its poster always exist together. The keys may be
    -- written while the row is still PENDING: an unsigned key is useless, and the
    -- playback route refuses anything that is not APPROVED at read time.
    CONSTRAINT "athlete_videos_public_pair_check" CHECK (
        ("public_key" IS NULL) = ("poster_key" IS NULL)
    ),
    CONSTRAINT "athlete_videos_rejection_check"
        CHECK ("status" <> 'REJECTED' OR "rejection_reason" IS NOT NULL),
    CONSTRAINT "athlete_videos_profile_fkey"
        FOREIGN KEY ("athlete_profile_id") REFERENCES "athlete_profiles"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "athlete_videos_object_key_key" ON "athlete_videos"("object_key");
CREATE UNIQUE INDEX "athlete_videos_public_key_key" ON "athlete_videos"("public_key");
CREATE UNIQUE INDEX "athlete_videos_poster_key_key" ON "athlete_videos"("poster_key");
CREATE INDEX "athlete_videos_profile_status_created_idx"
    ON "athlete_videos"("athlete_profile_id", "status", "created_at" DESC);
CREATE INDEX "athlete_videos_status_created_idx" ON "athlete_videos"("status", "created_at");

CREATE TABLE "video_likes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "video_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "video_likes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "video_likes_video_fkey" FOREIGN KEY ("video_id") REFERENCES "athlete_videos"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "video_likes_user_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "video_likes_video_user_key" ON "video_likes"("video_id", "user_id");
CREATE INDEX "video_likes_video_id_idx" ON "video_likes"("video_id");

CREATE TABLE "video_views" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "video_id" UUID NOT NULL,
    "viewer_key" CHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "video_views_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "video_views_viewer_key_format_check" CHECK ("viewer_key" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "video_views_video_fkey" FOREIGN KEY ("video_id") REFERENCES "athlete_videos"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "video_views_video_viewer_key" ON "video_views"("video_id", "viewer_key");

CREATE TABLE "video_comments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "video_id" UUID NOT NULL,
    "author_user_id" UUID NOT NULL,
    "body" VARCHAR(3000) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "hidden_at" TIMESTAMPTZ(6),
    CONSTRAINT "video_comments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "video_comments_body_length_check" CHECK (char_length("body") BETWEEN 1 AND 3000),
    CONSTRAINT "video_comments_video_fkey" FOREIGN KEY ("video_id") REFERENCES "athlete_videos"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "video_comments_author_fkey" FOREIGN KEY ("author_user_id") REFERENCES "users"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "video_comments_video_created_idx"
    ON "video_comments"("video_id", "created_at" DESC, "id" DESC);

CREATE TABLE "video_reports" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "video_id" UUID NOT NULL,
    "reporter_user_id" UUID NOT NULL,
    "reason" "PhotoReportReason" NOT NULL,
    "note" VARCHAR(200),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "video_reports_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "video_reports_video_fkey" FOREIGN KEY ("video_id") REFERENCES "athlete_videos"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "video_reports_reporter_fkey" FOREIGN KEY ("reporter_user_id") REFERENCES "users"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "video_reports_video_reporter_key"
    ON "video_reports"("video_id", "reporter_user_id");
CREATE INDEX "video_reports_video_id_idx" ON "video_reports"("video_id");

CREATE TABLE "content_rules_acceptances" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "accepted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "content_rules_acceptances_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "content_rules_acceptances_version_check" CHECK ("version" >= 1),
    CONSTRAINT "content_rules_acceptances_user_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "content_rules_acceptances_user_key" ON "content_rules_acceptances"("user_id");

-- Least privilege for the runtime role. A clip is never deleted by the app (a
-- deletion is `deleted_at`), a report is append-only evidence, and a comment can
-- be withdrawn by its author (DELETE) or hidden by staff (UPDATE).
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'kfa_app') THEN
        EXECUTE 'REVOKE ALL ON TABLE public.athlete_videos, public.video_likes, public.video_views, public.video_comments, public.video_reports, public.content_rules_acceptances FROM kfa_app';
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