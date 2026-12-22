-- Stage 23: the athlete the home page holds up as the season's champion.
--
-- One row at most. `slot` is the primary key and the CHECK pins it to 1, so the
-- panel replaces the champion when the season turns instead of piling rows up.
-- The profile is the card's link target and the source of its name and photo;
-- `headline` is the championship title the card prints; `enabled` hides the
-- section without forgetting the choice.
--
-- The profile is required, and deleting a profile takes its champion row with it
-- (ON DELETE CASCADE): a card must never point at a resume that no longer exists.

CREATE TABLE "season_champions" (
    "slot" INTEGER NOT NULL DEFAULT 1,
    "athlete_profile_id" UUID NOT NULL,
    "headline" VARCHAR(120) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "updated_by_id" UUID NOT NULL,
    CONSTRAINT "season_champions_pkey" PRIMARY KEY ("slot"),
    CONSTRAINT "season_champions_slot_check" CHECK ("slot" = 1),
    CONSTRAINT "season_champions_headline_length_check"
        CHECK (char_length(btrim("headline")) BETWEEN 1 AND 120),
    CONSTRAINT "season_champions_athlete_profile_id_key" UNIQUE ("athlete_profile_id"),
    CONSTRAINT "season_champions_athlete_profile_id_fkey"
        FOREIGN KEY ("athlete_profile_id") REFERENCES "athlete_profiles"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "season_champions_updated_by_id_fkey"
        FOREIGN KEY ("updated_by_id") REFERENCES "users"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE
);

-- Least privilege for the runtime role: the one row is written, replaced and
-- cleared by the panel, so the app may insert, update and delete here.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'kfa_app') THEN
        EXECUTE 'REVOKE ALL ON TABLE public.season_champions FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.season_champions TO kfa_app';
    END IF;
END
$$;