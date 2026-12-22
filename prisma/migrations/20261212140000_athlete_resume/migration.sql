-- Stage 22: the public athlete resume.
--
-- The resume the site shows at `/athletes/<id>` needs a few facts that did not
-- exist anywhere: what belt the athlete holds, the weight class they compete in,
-- a one-line bio, their Instagram handle and their fight record. All of them are
-- optional (the page prints what is filled and omits the rest), and the two
-- counts default to zero so a new profile reads as "no fights yet" rather than
-- as missing data.
--
-- A competition result also learns the placement and the weight class it was
-- fought in, so the medal tally on the resume is a fact rather than a guess.

ALTER TABLE "athlete_profiles"
    ADD COLUMN "belt" VARCHAR(30),
    ADD COLUMN "weight_class" VARCHAR(20),
    ADD COLUMN "bio" VARCHAR(160),
    ADD COLUMN "instagram_handle" VARCHAR(30),
    ADD COLUMN "wins" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "losses" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "athlete_profiles"
    ADD CONSTRAINT "athlete_profiles_belt_length_check"
        CHECK ("belt" IS NULL OR char_length("belt") BETWEEN 1 AND 30),
    ADD CONSTRAINT "athlete_profiles_weight_class_check"
        CHECK (
            "weight_class" IS NULL
            OR "weight_class" IN ('lightweight', 'welterweight', 'middleweight', 'heavyweight')
        ),
    ADD CONSTRAINT "athlete_profiles_bio_length_check"
        CHECK ("bio" IS NULL OR char_length("bio") BETWEEN 1 AND 160),
    -- A handle is letters, digits, dots and underscores; a leading or trailing
    -- dot is refused because Instagram refuses it too.
    ADD CONSTRAINT "athlete_profiles_instagram_handle_check"
        CHECK (
            "instagram_handle" IS NULL
            OR (
                "instagram_handle" ~ '^[A-Za-z0-9._]{1,30}$'
                AND "instagram_handle" !~ '^\.'
                AND "instagram_handle" !~ '\.$'
                AND "instagram_handle" !~ '\.\.'
            )
        ),
    ADD CONSTRAINT "athlete_profiles_record_check"
        CHECK ("wins" >= 0 AND "losses" >= 0);

ALTER TABLE "competition_results"
    ADD COLUMN "placement" INTEGER,
    ADD COLUMN "weight_class" VARCHAR(20);

ALTER TABLE "competition_results"
    ADD CONSTRAINT "competition_results_placement_check"
        CHECK ("placement" IS NULL OR "placement" BETWEEN 1 AND 99),
    ADD CONSTRAINT "competition_results_weight_class_check"
        CHECK (
            "weight_class" IS NULL
            OR "weight_class" IN ('lightweight', 'welterweight', 'middleweight', 'heavyweight')
        );

-- The runtime role already holds table-level SELECT, INSERT and UPDATE on both
-- tables, so the new columns need no grant of their own.