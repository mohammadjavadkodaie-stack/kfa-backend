-- Stage 22: the slides of the home page hero.
--
-- Two tables, because a slide is read far more often than its picture is:
--
--   1. `hero_slides` holds what the panel writes - a title, an optional line, an
--      optional button and the moment the slide counts down to;
--   2. `hero_slide_images` holds the picture itself, one row per slide, so a
--      list of slides never carries a megabyte of image bytes with it.
--
-- The button of a slide is a site path or nothing: the CHECK keeps the label
-- and the address together, and the API validates the path before it is stored.

CREATE TABLE "hero_slides" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "position" INTEGER NOT NULL DEFAULT 0,
    "title" VARCHAR(120) NOT NULL,
    "subtitle" VARCHAR(160),
    "cta_label" VARCHAR(60),
    "cta_href" VARCHAR(300),
    "countdown_at" TIMESTAMPTZ(6),
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "created_by_id" UUID NOT NULL,
    CONSTRAINT "hero_slides_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hero_slides_title_length_check"
        CHECK (char_length("title") BETWEEN 1 AND 120),
    CONSTRAINT "hero_slides_position_check" CHECK ("position" >= 0),
    -- A button is a label and an address; half of one is a broken link.
    CONSTRAINT "hero_slides_cta_pair_check" CHECK (
        ("cta_label" IS NULL AND "cta_href" IS NULL)
        OR
        ("cta_label" IS NOT NULL AND "cta_href" IS NOT NULL)
    ),
    CONSTRAINT "hero_slides_created_by_fkey"
        FOREIGN KEY ("created_by_id") REFERENCES "users"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "hero_slides_position_idx" ON "hero_slides"("position", "created_at");

CREATE TABLE "hero_slide_images" (
    "slide_id" UUID NOT NULL,
    "bytes" BYTEA NOT NULL,
    "content_type" VARCHAR(32) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "hero_slide_images_pkey" PRIMARY KEY ("slide_id"),
    CONSTRAINT "hero_slide_images_size_check"
        CHECK ("size_bytes" > 0 AND "size_bytes" <= 4194304),
    CONSTRAINT "hero_slide_images_type_check"
        CHECK ("content_type" IN ('image/jpeg', 'image/png', 'image/webp')),
    CONSTRAINT "hero_slide_images_slide_id_fkey"
        FOREIGN KEY ("slide_id") REFERENCES "hero_slides"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

-- Least privilege for the runtime role: a slide is created, edited, reordered
-- and deleted, and its picture replaced - so this is one of the few tables the
-- app may DELETE from. Nothing else on these tables is granted.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'kfa_app') THEN
        EXECUTE 'REVOKE ALL ON TABLE public.hero_slides, public.hero_slide_images FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.hero_slides TO kfa_app';
        EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.hero_slide_images TO kfa_app';
    END IF;
END
$$;