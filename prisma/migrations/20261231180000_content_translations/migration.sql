-- Stage 33: the other languages of the content a person types.
--
-- Every text the site prints is written in Persian first and stored in the row
-- of its own feature. `content_translations` holds the English, Turkish and
-- Arabic version of those texts: one row per entity, language and set of field
-- texts, where `texts` is an object of `field -> text` for the fields the entity
-- type allows (the application validates the shape before a row is written and
-- the same allowlist decides what may be overlaid on a public answer).
--
-- There is no foreign key on `entity_id` on purpose: the column points at seven
-- different tables, and slugs (a company) and slots (the champion card) are not
-- uuids. A translation of a deleted entity is never read again - every read goes
-- through the entity - so a leftover row is invisible rather than wrong.

CREATE TABLE "content_translations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "entity_type" VARCHAR(32) NOT NULL,
    "entity_id" VARCHAR(64) NOT NULL,
    "locale" VARCHAR(2) NOT NULL,
    "texts" JSONB NOT NULL,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "content_translations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "content_translations_locale_check" CHECK ("locale" IN ('en', 'tr', 'ar')),
    CONSTRAINT "content_translations_entity_type_check"
        CHECK (
            "entity_type" IN (
                'athlete_profile',
                'athlete_highlight',
                'competition_result',
                'hero_slide',
                'archive_video',
                'company',
                'season_champion'
            )
        ),
    CONSTRAINT "content_translations_entity_id_check"
        CHECK ("entity_id" ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,63}$'),
    CONSTRAINT "content_translations_texts_object_check" CHECK (jsonb_typeof("texts") = 'object'),
    -- The largest card is a 2 000 character description in three fields; 12 kB
    -- is a generous ceiling that still keeps one row small.
    CONSTRAINT "content_translations_texts_size_check"
        CHECK (octet_length("texts"::text) <= 12000)
);

CREATE UNIQUE INDEX "content_translations_entity_type_entity_id_locale_key"
    ON "content_translations"("entity_type", "entity_id", "locale");

-- Least privilege for the runtime role: the panel saves a full set (delete and
-- insert) inside one transaction, and a public read only selects.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'kfa_app') THEN
        EXECUTE 'REVOKE ALL ON TABLE public.content_translations FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.content_translations TO kfa_app';
    END IF;
END
$$;