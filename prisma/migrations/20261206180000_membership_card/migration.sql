-- Stage 21: the athlete membership card, the competition period it is valid for
-- and the national-id number the card prints.
--
-- Three rules shape the tables:
--
--   1. a card is valid while its own row says ACTIVE *and* the competition
--      period it was issued for is OPEN *and* today is inside that period, so
--      closing one period invalidates every card of that period at once;
--   2. one profile holds at most one card per period, and at most one period is
--      OPEN at any moment (both enforced by unique indexes);
--   3. the runtime role never deletes a card or a period - a revocation and a
--      closure are stamps - and the national-id number is stored only as an
--      AES-256-GCM envelope (ciphertext, IV, tag and the wrapping key id).

CREATE TYPE "CompetitionPeriodStatus" AS ENUM ('OPEN', 'CLOSED');
CREATE TYPE "MembershipCardStatus" AS ENUM ('ACTIVE', 'REVOKED');

CREATE TABLE "competition_periods" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "title" VARCHAR(120) NOT NULL,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "status" "CompetitionPeriodStatus" NOT NULL DEFAULT 'OPEN',
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "closed_at" TIMESTAMPTZ(6),
    "closed_by_id" UUID,
    CONSTRAINT "competition_periods_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "competition_periods_title_length_check"
        CHECK (char_length("title") BETWEEN 2 AND 120),
    -- `ends_on` may equal `starts_on`: a one-day competition is a period too.
    CONSTRAINT "competition_periods_range_check" CHECK ("ends_on" >= "starts_on"),
    -- A closed period always carries who closed it and when; an open one neither.
    CONSTRAINT "competition_periods_closure_check" CHECK (
        ("status" = 'OPEN' AND "closed_at" IS NULL AND "closed_by_id" IS NULL)
        OR
        ("status" = 'CLOSED' AND "closed_at" IS NOT NULL AND "closed_by_id" IS NOT NULL)
    ),
    CONSTRAINT "competition_periods_created_by_fkey"
        FOREIGN KEY ("created_by_id") REFERENCES "users"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "competition_periods_closed_by_fkey"
        FOREIGN KEY ("closed_by_id") REFERENCES "users"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE
);

-- One competition at a time. The indexed expression is a constant and the
-- predicate excludes the closed rows, so history stays unconstrained while a
-- second OPEN period becomes a unique violation (23505).
CREATE UNIQUE INDEX "competition_periods_single_open_key"
    ON "competition_periods" ((true))
    WHERE "status" = 'OPEN';
CREATE INDEX "competition_periods_starts_on_idx"
    ON "competition_periods"("starts_on" DESC);

-- The serial of a card is a human-readable, gapless number handed out by this
-- sequence. It starts at 1001 so the first card does not read as `000001`.
CREATE SEQUENCE "membership_card_serial_seq" AS INTEGER START WITH 1001 INCREMENT BY 1;

CREATE TABLE "membership_cards" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "athlete_profile_id" UUID NOT NULL,
    "competition_period_id" UUID NOT NULL,
    "serial" VARCHAR(24) NOT NULL,
    "code" VARCHAR(24) NOT NULL,
    "status" "MembershipCardStatus" NOT NULL DEFAULT 'ACTIVE',
    "issued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "revoked_at" TIMESTAMPTZ(6),
    "revoked_by_id" UUID,
    "revoked_reason" VARCHAR(300),
    CONSTRAINT "membership_cards_pkey" PRIMARY KEY ("id"),
    -- Upper case latin letters, digits and one dash: `KFA-26-001001`.
    CONSTRAINT "membership_cards_serial_format_check"
        CHECK ("serial" ~ '^KFA-[0-9]{2}-[0-9]{6,9}$'),
    -- Crockford base32 (no I, L, O, U), grouped as XXXX-XXXX-XXXX.
    CONSTRAINT "membership_cards_code_format_check"
        CHECK ("code" ~ '^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$'),
    -- A revoked card always carries who revoked it and when; an active one neither.
    CONSTRAINT "membership_cards_revocation_check" CHECK (
        ("status" = 'ACTIVE' AND "revoked_at" IS NULL AND "revoked_by_id" IS NULL)
        OR
        ("status" = 'REVOKED' AND "revoked_at" IS NOT NULL AND "revoked_by_id" IS NOT NULL)
    ),
    CONSTRAINT "membership_cards_reason_length_check"
        CHECK ("revoked_reason" IS NULL OR char_length("revoked_reason") BETWEEN 2 AND 300),
    CONSTRAINT "membership_cards_profile_fkey"
        FOREIGN KEY ("athlete_profile_id") REFERENCES "athlete_profiles"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "membership_cards_period_fkey"
        FOREIGN KEY ("competition_period_id") REFERENCES "competition_periods"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "membership_cards_revoked_by_fkey"
        FOREIGN KEY ("revoked_by_id") REFERENCES "users"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "membership_cards_serial_key" ON "membership_cards"("serial");
CREATE UNIQUE INDEX "membership_cards_code_key" ON "membership_cards"("code");
-- One card per athlete per period; a new competition is a new row.
CREATE UNIQUE INDEX "membership_cards_profile_period_key"
    ON "membership_cards"("athlete_profile_id", "competition_period_id");
CREATE INDEX "membership_cards_period_status_idx"
    ON "membership_cards"("competition_period_id", "status");

-- The national-id number of the card holder. It is deliberately denser than the
-- rest of the profile: the number is printed in full on the card, so the row
-- only ever holds the envelope the API can unwrap - never the digits.
ALTER TABLE "athlete_profiles" ADD COLUMN "national_id_ciphertext" BYTEA;
ALTER TABLE "athlete_profiles" ADD COLUMN "national_id_wrapped_dek" BYTEA;
ALTER TABLE "athlete_profiles" ADD COLUMN "national_id_iv" BYTEA;
ALTER TABLE "athlete_profiles" ADD COLUMN "national_id_auth_tag" BYTEA;
ALTER TABLE "athlete_profiles" ADD COLUMN "national_id_key_id" VARCHAR(32);
ALTER TABLE "athlete_profiles" ADD COLUMN "national_id_updated_at" TIMESTAMPTZ(6);

-- All six columns exist together or none of them: a half-written envelope can
-- never be mistaken for a stored number.
ALTER TABLE "athlete_profiles" ADD CONSTRAINT "athlete_profiles_national_id_envelope_check" CHECK (
    (
        "national_id_ciphertext" IS NULL
        AND "national_id_wrapped_dek" IS NULL
        AND "national_id_iv" IS NULL
        AND "national_id_auth_tag" IS NULL
        AND "national_id_key_id" IS NULL
        AND "national_id_updated_at" IS NULL
    )
    OR
    (
        "national_id_ciphertext" IS NOT NULL
        AND "national_id_wrapped_dek" IS NOT NULL
        AND "national_id_iv" IS NOT NULL
        AND "national_id_auth_tag" IS NOT NULL
        AND "national_id_key_id" IS NOT NULL
        AND "national_id_updated_at" IS NOT NULL
    )
);
ALTER TABLE "athlete_profiles" ADD CONSTRAINT "athlete_profiles_national_id_wrapped_dek_length_check"
    CHECK ("national_id_wrapped_dek" IS NULL OR octet_length("national_id_wrapped_dek") BETWEEN 16 AND 256);
ALTER TABLE "athlete_profiles" ADD CONSTRAINT "athlete_profiles_national_id_iv_length_check"
    CHECK ("national_id_iv" IS NULL OR octet_length("national_id_iv") = 12);
ALTER TABLE "athlete_profiles" ADD CONSTRAINT "athlete_profiles_national_id_auth_tag_length_check"
    CHECK ("national_id_auth_tag" IS NULL OR octet_length("national_id_auth_tag") = 16);
-- A card prints digits and nothing else. The CHECK is on the ciphertext only:
-- the plaintext never reaches a constraint, a log or an index.
ALTER TABLE "athlete_profiles" ADD CONSTRAINT "athlete_profiles_national_id_ciphertext_length_check"
    CHECK ("national_id_ciphertext" IS NULL OR octet_length("national_id_ciphertext") BETWEEN 1 AND 64);

-- Least privilege for the runtime role. A period is opened and closed, a card is
-- issued and revoked: nothing here is ever deleted, and the serial sequence is
-- advanced by the app (`nextval`), which is why it needs USAGE and UPDATE.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'kfa_app') THEN
        EXECUTE 'REVOKE ALL ON TABLE public.competition_periods, public.membership_cards FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT SELECT, INSERT ON TABLE public.competition_periods TO kfa_app';
        EXECUTE 'GRANT UPDATE (status, closed_at, closed_by_id) ON TABLE public.competition_periods TO kfa_app';
        EXECUTE 'GRANT SELECT, INSERT ON TABLE public.membership_cards TO kfa_app';
        EXECUTE 'GRANT UPDATE (status, revoked_at, revoked_by_id, revoked_reason) ON TABLE public.membership_cards TO kfa_app';
        EXECUTE 'REVOKE ALL ON SEQUENCE public.membership_card_serial_seq FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE public.membership_card_serial_seq TO kfa_app';
    END IF;
END
$$;