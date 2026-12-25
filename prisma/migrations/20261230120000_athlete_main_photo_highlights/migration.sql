-- Stage 31: the main photo of an athlete and the career highlights of a resume.
--
-- `profile_photos.is_main` marks the one APPROVED photo a profile uses as its
-- portrait: the profile header and the athlete directory read it, and the posts
-- grid lists every OTHER approved photo. A partial unique index keeps at most
-- one main photo per profile.

ALTER TABLE "profile_photos" ADD COLUMN "is_main" BOOLEAN NOT NULL DEFAULT false;

-- Only an approved photo may be the portrait: a pending upload is not public
-- and must not become the face of a profile before review.
ALTER TABLE "profile_photos"
    ADD CONSTRAINT "profile_photos_main_is_approved_check"
    CHECK (NOT "is_main" OR "status" = 'APPROVED');

CREATE UNIQUE INDEX "profile_photos_one_main_per_profile_key"
    ON "profile_photos"("athlete_profile_id") WHERE "is_main";

-- `athlete_highlights` holds the lines of the resume the results table cannot
-- express: national-team terms, flag-bearer honours, coaching camps and the
-- dans of other arts. One row per line, ordered by `position`, smaller first.

CREATE TABLE "athlete_highlights" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "athlete_profile_id" UUID NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "text" VARCHAR(200) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "athlete_highlights_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "athlete_highlights_position_check" CHECK ("position" BETWEEN 0 AND 999),
    CONSTRAINT "athlete_highlights_text_length_check"
        CHECK (char_length(btrim("text")) BETWEEN 1 AND 200),
    CONSTRAINT "athlete_highlights_text_plain_check"
        CHECK ("text" = btrim("text") AND "text" !~ '[[:cntrl:]]' AND "text" !~ '[<>]'),
    CONSTRAINT "athlete_highlights_athlete_profile_id_fkey"
        FOREIGN KEY ("athlete_profile_id") REFERENCES "athlete_profiles"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "athlete_highlights_athlete_profile_id_position_key"
    ON "athlete_highlights"("athlete_profile_id", "position");

-- Least privilege for the runtime role: an athlete profile deletion cascades
-- here, so the app may select, insert, update and delete its own lines.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'kfa_app') THEN
        EXECUTE 'REVOKE ALL ON TABLE public.athlete_highlights FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.athlete_highlights TO kfa_app';
    END IF;
END
$$;