-- Stage 28: the news page.
--
-- `news_items` holds one piece of news with its text in four languages: each
-- language has its own title, summary and body column, the Persian triple is
-- required and the other three stay NULL until the editor fills them (a reader
-- of that language then sees the Persian text). `news_images` holds the optional
-- picture of one item in its own table, so the list never reads the bytes.

CREATE TABLE "news_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "published_at" DATE NOT NULL,
    "title_fa" VARCHAR(200) NOT NULL,
    "summary_fa" VARCHAR(500),
    "body_fa" VARCHAR(8000) NOT NULL,
    "title_en" VARCHAR(200),
    "summary_en" VARCHAR(500),
    "body_en" VARCHAR(8000),
    "title_tr" VARCHAR(200),
    "summary_tr" VARCHAR(500),
    "body_tr" VARCHAR(8000),
    "title_ar" VARCHAR(200),
    "summary_ar" VARCHAR(500),
    "body_ar" VARCHAR(8000),
    "created_by_id" UUID NOT NULL,
    "updated_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "news_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "news_items_title_fa_length_check"
        CHECK (char_length(btrim("title_fa")) BETWEEN 1 AND 200),
    CONSTRAINT "news_items_body_fa_length_check"
        CHECK (char_length(btrim("body_fa")) BETWEEN 1 AND 8000),
    CONSTRAINT "news_items_summary_fa_length_check"
        CHECK ("summary_fa" IS NULL OR char_length(btrim("summary_fa")) BETWEEN 1 AND 500),
    CONSTRAINT "news_items_title_en_length_check"
        CHECK ("title_en" IS NULL OR char_length(btrim("title_en")) BETWEEN 1 AND 200),
    CONSTRAINT "news_items_body_en_length_check"
        CHECK ("body_en" IS NULL OR char_length(btrim("body_en")) BETWEEN 1 AND 8000),
    CONSTRAINT "news_items_summary_en_length_check"
        CHECK ("summary_en" IS NULL OR char_length(btrim("summary_en")) BETWEEN 1 AND 500),
    CONSTRAINT "news_items_title_tr_length_check"
        CHECK ("title_tr" IS NULL OR char_length(btrim("title_tr")) BETWEEN 1 AND 200),
    CONSTRAINT "news_items_body_tr_length_check"
        CHECK ("body_tr" IS NULL OR char_length(btrim("body_tr")) BETWEEN 1 AND 8000),
    CONSTRAINT "news_items_summary_tr_length_check"
        CHECK ("summary_tr" IS NULL OR char_length(btrim("summary_tr")) BETWEEN 1 AND 500),
    CONSTRAINT "news_items_title_ar_length_check"
        CHECK ("title_ar" IS NULL OR char_length(btrim("title_ar")) BETWEEN 1 AND 200),
    CONSTRAINT "news_items_body_ar_length_check"
        CHECK ("body_ar" IS NULL OR char_length(btrim("body_ar")) BETWEEN 1 AND 8000),
    CONSTRAINT "news_items_summary_ar_length_check"
        CHECK ("summary_ar" IS NULL OR char_length(btrim("summary_ar")) BETWEEN 1 AND 500)
);

CREATE INDEX "news_items_published_at_id_idx"
    ON "news_items"("published_at" DESC, "id" DESC);

CREATE TABLE "news_images" (
    "news_id" UUID NOT NULL,
    "bytes" BYTEA NOT NULL,
    "content_type" VARCHAR(32) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "news_images_pkey" PRIMARY KEY ("news_id"),
    CONSTRAINT "news_images_size_check"
        CHECK ("size_bytes" > 0 AND "size_bytes" <= 2097152),
    CONSTRAINT "news_images_type_check"
        CHECK ("content_type" IN ('image/jpeg', 'image/png', 'image/webp')),
    CONSTRAINT "news_images_news_id_fkey"
        FOREIGN KEY ("news_id") REFERENCES "news_items"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

-- Least privilege for the runtime role: the panel writes news and its pictures,
-- so the app may select, insert, update and delete here.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'kfa_app') THEN
        EXECUTE 'REVOKE ALL ON TABLE public.news_items, public.news_images FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.news_items TO kfa_app';
        EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.news_images TO kfa_app';
    END IF;
END
$$;