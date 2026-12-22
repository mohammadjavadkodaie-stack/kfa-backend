-- Stage 19: the one live broadcast of the site.
CREATE TABLE "live_stream" (
    "id" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "video_id" VARCHAR(11),
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "live_stream_pkey" PRIMARY KEY ("id")
);

-- One broadcast, not a queue of them.
ALTER TABLE "live_stream" ADD CONSTRAINT "live_stream_singleton_check" CHECK (id = 1);

-- The only row, seeded here because the runtime role may not insert one.
INSERT INTO live_stream (id, enabled, video_id, updated_at) VALUES (1, false, NULL, now());

-- The runtime role reads the row and flips the switch with the id, and nothing
-- else: no INSERT (seeded above), no DELETE and no TRUNCATE. The id never moves,
-- so the UPDATE is column-level and covers only the switch, the id and its stamp.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'kfa_app') THEN
        EXECUTE 'REVOKE ALL ON TABLE public.live_stream FROM PUBLIC, kfa_app';
        EXECUTE 'GRANT SELECT ON TABLE public.live_stream TO kfa_app';
        EXECUTE 'GRANT UPDATE (enabled, video_id, updated_at) ON TABLE public.live_stream TO kfa_app';
    END IF;
END
$$;
