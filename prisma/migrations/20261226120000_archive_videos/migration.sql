-- Stage 27: the archive of past broadcasts.
--
-- `archive_videos` holds every old bout the site shows, whether it was a live
-- broadcast of the site or a video that only lives on YouTube. A row stores the
-- eleven character YouTube id (never a link), the title, an optional
-- description and the day of the bout, which orders the list newest first.

CREATE TABLE "archive_videos" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "video_id" VARCHAR(11) NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "description" VARCHAR(2000),
    "event_date" DATE NOT NULL,
    "created_by_id" UUID NOT NULL,
    "updated_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "archive_videos_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "archive_videos_video_id_pattern_check"
        CHECK ("video_id" ~ '^[A-Za-z0-9_-]{11}$'),
    CONSTRAINT "archive_videos_title_length_check"
        CHECK (char_length(btrim("title")) BETWEEN 1 AND 160),
    CONSTRAINT "archive_videos_description_length_check"
        CHECK ("description" IS NULL OR char_length(btrim("description")) BETWEEN 1 AND 2000)
);

CREATE UNIQUE INDEX "archive_videos_video_id_key" ON "archive_videos"("video_id");

CREATE INDEX "archive_videos_event_date_id_idx"
    ON "archive_videos"("event_date" DESC, "id" DESC);

-- Least privilege for the runtime role: the panel adds, corrects and removes
-- archive rows, so the app may select, insert, update and delete here.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'kfa_app') THEN
        EXECUTE 'REVOKE ALL ON TABLE public.archive_videos FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.archive_videos TO kfa_app';
    END IF;
END
$$;