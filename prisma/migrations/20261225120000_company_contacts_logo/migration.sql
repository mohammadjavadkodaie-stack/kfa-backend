-- Stage 25: the public face of a partner company gains its channels and logo.
--
--  1. `company_contacts` holds the channels a company publishes - Instagram,
--     Telegram, e-mail, WhatsApp, phone, Facebook, LinkedIn - as rows, because a
--     company has as many of them as it has (three pages, two numbers). `label`
--     is the optional line that says whose channel it is;
--  2. `company_logos` holds the one logo picture of a company in its own table,
--     so listing companies never reads the bytes.
--
-- Both cascade with the company: a soft-deleted company keeps its rows (the
-- `deleted_at` predicate is what hides it), and a purged one takes them along.

CREATE TYPE "CompanyContactKind" AS ENUM (
    'INSTAGRAM',
    'TELEGRAM',
    'EMAIL',
    'WHATSAPP',
    'PHONE',
    'FACEBOOK',
    'LINKEDIN'
);

CREATE TABLE "company_contacts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "kind" "CompanyContactKind" NOT NULL,
    "label" VARCHAR(120),
    "value" VARCHAR(300) NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "company_contacts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "company_contacts_value_length_check"
        CHECK (char_length(btrim("value")) BETWEEN 1 AND 300),
    CONSTRAINT "company_contacts_label_length_check"
        CHECK ("label" IS NULL OR char_length(btrim("label")) BETWEEN 1 AND 120),
    CONSTRAINT "company_contacts_position_check" CHECK ("position" >= 0),
    CONSTRAINT "company_contacts_company_id_fkey"
        FOREIGN KEY ("company_id") REFERENCES "companies"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "company_contacts_company_id_position_idx"
    ON "company_contacts"("company_id", "position");

CREATE TABLE "company_logos" (
    "company_id" UUID NOT NULL,
    "bytes" BYTEA NOT NULL,
    "content_type" VARCHAR(32) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "company_logos_pkey" PRIMARY KEY ("company_id"),
    CONSTRAINT "company_logos_size_check"
        CHECK ("size_bytes" > 0 AND "size_bytes" <= 1048576),
    CONSTRAINT "company_logos_type_check"
        CHECK ("content_type" IN ('image/jpeg', 'image/png', 'image/webp')),
    CONSTRAINT "company_logos_company_id_fkey"
        FOREIGN KEY ("company_id") REFERENCES "companies"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

-- Least privilege for the runtime role: the channels and the logo are written
-- and replaced by the panel, so the app may insert, update and delete here.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'kfa_app') THEN
        EXECUTE 'REVOKE ALL ON TABLE public.company_contacts, public.company_logos FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.company_contacts TO kfa_app';
        EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.company_logos TO kfa_app';
    END IF;
END
$$;
