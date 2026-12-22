-- Stage 24: the public content the home page and the directories print.
--
--  1. `events` is the public calendar: a name, a host city, an ISO alpha-2
--     country, two plain calendar days and the registration state;
--  2. `site_stats` is the singleton row behind the home stats bar;
--  3. `athlete_rankings.previous_rank` remembers the rank an athlete held before
--     the last recompute moved them, so the standings can print the arrow.
--
-- The dates are DATE, not TIMESTAMPTZ: a tournament runs from the 14th to the
-- 20th in every timezone, and the CHECK keeps the range whole.

CREATE TYPE "EventStatus" AS ENUM ('OPEN', 'FULL');

CREATE TABLE "events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" VARCHAR(120) NOT NULL,
    "city" VARCHAR(80) NOT NULL,
    "country" VARCHAR(2) NOT NULL,
    "starts_at" DATE NOT NULL,
    "ends_at" DATE NOT NULL,
    "status" "EventStatus" NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "events_name_length_check" CHECK (char_length(btrim("name")) BETWEEN 1 AND 120),
    CONSTRAINT "events_city_length_check" CHECK (char_length(btrim("city")) BETWEEN 1 AND 80),
    CONSTRAINT "events_country_check" CHECK ("country" ~ '^[A-Z]{2}$'),
    CONSTRAINT "events_range_check" CHECK ("ends_at" >= "starts_at")
);

-- The public list walks the calendar in start order; the id keeps the order
-- total so a cursor page can never repeat or skip a row.
CREATE INDEX "events_starts_at_id_idx" ON "events"("starts_at", "id");

CREATE TABLE "site_stats" (
    "slot" INTEGER NOT NULL DEFAULT 1,
    "countries" INTEGER NOT NULL,
    "athletes" VARCHAR(40) NOT NULL,
    "weight_classes" INTEGER NOT NULL,
    "prize_pool" VARCHAR(40) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "site_stats_pkey" PRIMARY KEY ("slot"),
    CONSTRAINT "site_stats_slot_check" CHECK ("slot" = 1),
    CONSTRAINT "site_stats_countries_check" CHECK ("countries" >= 0),
    CONSTRAINT "site_stats_weight_classes_check" CHECK ("weight_classes" >= 0),
    CONSTRAINT "site_stats_athletes_check" CHECK (char_length(btrim("athletes")) BETWEEN 1 AND 40),
    CONSTRAINT "site_stats_prize_pool_check" CHECK (char_length(btrim("prize_pool")) BETWEEN 1 AND 40)
);

-- The row exists from the first migration, like `site_state` and `live_stream`:
-- the public read always finds one row and the seed (or the panel) overwrites it.
INSERT INTO "site_stats" ("slot", "countries", "athletes", "weight_classes", "prize_pool", "updated_at")
VALUES (1, 0, '0', 0, '-', now());

ALTER TABLE "athlete_rankings" ADD COLUMN "previous_rank" INTEGER;

ALTER TABLE "athlete_rankings"
    ADD CONSTRAINT "athlete_rankings_previous_rank_check"
    CHECK ("previous_rank" IS NULL OR "previous_rank" > 0);

-- Least privilege for the runtime role: the calendar is read by everyone and
-- written by the panel, the stats row is read and updated. `events` may be
-- deleted (an event that was called off); the singleton row may not.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'kfa_app') THEN
        EXECUTE 'REVOKE ALL ON TABLE public.events, public.site_stats FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.events TO kfa_app';
        EXECUTE 'GRANT SELECT, UPDATE ON TABLE public.site_stats TO kfa_app';
    END IF;
END
$$;
