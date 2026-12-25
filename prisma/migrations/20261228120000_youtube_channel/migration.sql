-- Stage 29: the official YouTube channel of the organisation.
--
-- `youtube_channel` is a singleton like `live_stream`: the migration seeds the
-- one row empty, so the panel only ever updates it. `handle` is the name the
-- owner published (`KFAFightArena`, without the `@`), `channel_id` the `UC…` id
-- the server resolved from it. Both stay null until the panel connects a
-- channel; `last_synced_at` is when the archive last pulled the uploads.

CREATE TABLE "youtube_channel" (
    "id" INTEGER NOT NULL,
    "handle" VARCHAR(100),
    "channel_id" VARCHAR(24),
    "updated_by_id" UUID,
    "last_synced_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "youtube_channel_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "youtube_channel_singleton_check" CHECK (id = 1),
    CONSTRAINT "youtube_channel_handle_pattern_check"
        CHECK ("handle" IS NULL OR "handle" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{2,99}$'),
    CONSTRAINT "youtube_channel_channel_id_pattern_check"
        CHECK ("channel_id" IS NULL OR "channel_id" ~ '^UC[A-Za-z0-9_-]{22}$')
);

-- The only row, seeded here because the runtime role may not insert one.
INSERT INTO youtube_channel (id, handle, channel_id, updated_by_id, last_synced_at, updated_at)
VALUES (1, NULL, NULL, NULL, NULL, now());

-- The runtime role reads the row and moves the connection and the sync stamp,
-- and nothing else: no INSERT (seeded above), no DELETE and no TRUNCATE. The id
-- never moves, so the UPDATE is column-level.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'kfa_app') THEN
        EXECUTE 'REVOKE ALL ON TABLE public.youtube_channel FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT SELECT ON TABLE public.youtube_channel TO kfa_app';
        EXECUTE 'GRANT UPDATE (handle, channel_id, updated_by_id, last_synced_at, updated_at) ON TABLE public.youtube_channel TO kfa_app';
    END IF;
END
$$;