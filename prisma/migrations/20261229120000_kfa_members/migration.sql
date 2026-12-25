-- Stage 30: the KFA board members.
--
-- `kfa_members` holds one member of the board with the role in four languages
-- (Persian required, the other three stay NULL until the panel fills them) and
-- an optional biography, which only the president carries. `position` orders
-- the list, smaller first. `kfa_member_photos` holds the optional portrait of
-- one member in its own table, so the list never reads the bytes.

CREATE TABLE "kfa_members" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "full_name" VARCHAR(120) NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "role_fa" VARCHAR(120) NOT NULL,
    "role_en" VARCHAR(120),
    "role_tr" VARCHAR(120),
    "role_ar" VARCHAR(120),
    "bio_fa" VARCHAR(4000),
    "bio_en" VARCHAR(4000),
    "bio_tr" VARCHAR(4000),
    "bio_ar" VARCHAR(4000),
    "created_by_id" UUID NOT NULL,
    "updated_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "kfa_members_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "kfa_members_full_name_length_check"
        CHECK (char_length(btrim("full_name")) BETWEEN 1 AND 120),
    CONSTRAINT "kfa_members_position_check"
        CHECK ("position" BETWEEN 0 AND 9999),
    CONSTRAINT "kfa_members_role_fa_length_check"
        CHECK (char_length(btrim("role_fa")) BETWEEN 1 AND 120),
    CONSTRAINT "kfa_members_role_en_length_check"
        CHECK ("role_en" IS NULL OR char_length(btrim("role_en")) BETWEEN 1 AND 120),
    CONSTRAINT "kfa_members_role_tr_length_check"
        CHECK ("role_tr" IS NULL OR char_length(btrim("role_tr")) BETWEEN 1 AND 120),
    CONSTRAINT "kfa_members_role_ar_length_check"
        CHECK ("role_ar" IS NULL OR char_length(btrim("role_ar")) BETWEEN 1 AND 120),
    CONSTRAINT "kfa_members_bio_fa_length_check"
        CHECK ("bio_fa" IS NULL OR char_length(btrim("bio_fa")) BETWEEN 1 AND 4000),
    CONSTRAINT "kfa_members_bio_en_length_check"
        CHECK ("bio_en" IS NULL OR char_length(btrim("bio_en")) BETWEEN 1 AND 4000),
    CONSTRAINT "kfa_members_bio_tr_length_check"
        CHECK ("bio_tr" IS NULL OR char_length(btrim("bio_tr")) BETWEEN 1 AND 4000),
    CONSTRAINT "kfa_members_bio_ar_length_check"
        CHECK ("bio_ar" IS NULL OR char_length(btrim("bio_ar")) BETWEEN 1 AND 4000)
);

CREATE INDEX "kfa_members_position_created_at_id_idx"
    ON "kfa_members"("position", "created_at", "id");

CREATE TABLE "kfa_member_photos" (
    "member_id" UUID NOT NULL,
    "bytes" BYTEA NOT NULL,
    "content_type" VARCHAR(32) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "kfa_member_photos_pkey" PRIMARY KEY ("member_id"),
    CONSTRAINT "kfa_member_photos_size_check"
        CHECK ("size_bytes" > 0 AND "size_bytes" <= 2097152),
    CONSTRAINT "kfa_member_photos_type_check"
        CHECK ("content_type" IN ('image/jpeg', 'image/png', 'image/webp')),
    CONSTRAINT "kfa_member_photos_member_id_fkey"
        FOREIGN KEY ("member_id") REFERENCES "kfa_members"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

-- Least privilege for the runtime role: the panel writes members and their
-- pictures, so the app may select, insert, update and delete here.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'kfa_app') THEN
        EXECUTE 'REVOKE ALL ON TABLE public.kfa_members, public.kfa_member_photos FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.kfa_members TO kfa_app';
        EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.kfa_member_photos TO kfa_app';
    END IF;
END
$$;