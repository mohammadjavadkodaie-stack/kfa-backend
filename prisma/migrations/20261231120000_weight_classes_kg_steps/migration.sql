-- Stage 32: the weight classes are kilograms, not names.
--
-- The four named classes (lightweight .. heavyweight) are replaced by the
-- classes KFA actually runs: 45 kg to 90 kg in 3 kg steps, then one open class
-- above 90 kg. Nobody competes under 45 kg, so the lightest class is `kg45`.
--
-- Existing rows are mapped rather than dropped. A profile that knows its weight
-- gets the smallest class that still covers it (48 kg -> kg48, 91 kg ->
-- kg90plus) and is clamped into the range; a row without a weight keeps its old
-- meaning through a fixed table (lightweight -> kg57, welterweight -> kg66,
-- middleweight -> kg75, heavyweight -> kg90plus). A result follows its
-- athlete's weight when the profile has one, so a resume never shows a profile
-- and its results in two different classes.

-- The old constraint names go first: the new values would fail them.
ALTER TABLE "athlete_profiles"
    DROP CONSTRAINT "athlete_profiles_weight_class_check";
ALTER TABLE "competition_results"
    DROP CONSTRAINT "competition_results_weight_class_check";

UPDATE "competition_results" AS r
SET "weight_class" = CASE
        WHEN p."weight_kg" IS NULL THEN CASE r."weight_class"
            WHEN 'lightweight' THEN 'kg57'
            WHEN 'welterweight' THEN 'kg66'
            WHEN 'middleweight' THEN 'kg75'
            WHEN 'heavyweight' THEN 'kg90plus'
        END
        WHEN p."weight_kg" < 45 THEN 'kg45'
        WHEN p."weight_kg" > 90 THEN 'kg90plus'
        ELSE 'kg' || (45 + 3 * CEIL((p."weight_kg" - 45)::numeric / 3))::int::text
    END
FROM "athlete_profiles" AS p
WHERE r."athlete_profile_id" = p."id"
  AND r."weight_class" IS NOT NULL;

UPDATE "athlete_profiles"
SET "weight_class" = CASE
        WHEN "weight_kg" IS NULL THEN CASE "weight_class"
            WHEN 'lightweight' THEN 'kg57'
            WHEN 'welterweight' THEN 'kg66'
            WHEN 'middleweight' THEN 'kg75'
            WHEN 'heavyweight' THEN 'kg90plus'
        END
        WHEN "weight_kg" < 45 THEN 'kg45'
        WHEN "weight_kg" > 90 THEN 'kg90plus'
        ELSE 'kg' || (45 + 3 * CEIL(("weight_kg" - 45)::numeric / 3))::int::text
    END
WHERE "weight_class" IS NOT NULL;

ALTER TABLE "athlete_profiles"
    ADD CONSTRAINT "athlete_profiles_weight_class_check"
        CHECK (
            "weight_class" IS NULL
            OR "weight_class" IN (
                'kg45', 'kg48', 'kg51', 'kg54', 'kg57', 'kg60', 'kg63', 'kg66',
                'kg69', 'kg72', 'kg75', 'kg78', 'kg81', 'kg84', 'kg87', 'kg90',
                'kg90plus'
            )
        );

ALTER TABLE "competition_results"
    ADD CONSTRAINT "competition_results_weight_class_check"
        CHECK (
            "weight_class" IS NULL
            OR "weight_class" IN (
                'kg45', 'kg48', 'kg51', 'kg54', 'kg57', 'kg60', 'kg63', 'kg66',
                'kg69', 'kg72', 'kg75', 'kg78', 'kg81', 'kg84', 'kg87', 'kg90',
                'kg90plus'
            )
        );

-- The home page prints how many classes KFA runs; it said 18 while the old
-- vocabulary had four. Seventeen is the real count now (45..90 plus over 90).
UPDATE "site_stats" SET "weight_classes" = 17 WHERE "slot" = 1 AND "weight_classes" = 18;