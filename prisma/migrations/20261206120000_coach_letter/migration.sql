-- Stage 20: the teacher's letter a minor uploads, plus who vouches for them.

-- The document kind is a closed set; the new value is not used by this migration,
-- which is what PostgreSQL requires for ADD VALUE inside a transaction.
ALTER TYPE "DocumentKind" ADD VALUE IF NOT EXISTS 'COACH_LETTER';

ALTER TABLE "athlete_profiles" ADD COLUMN "coach_name" VARCHAR(120);
ALTER TABLE "athlete_profiles" ADD COLUMN "coach_phone" VARCHAR(32);
