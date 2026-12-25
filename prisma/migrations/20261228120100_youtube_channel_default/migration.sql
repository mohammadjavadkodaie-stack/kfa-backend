-- Stage 29: the channel the owner published, connected out of the box.
--
-- The first migration for this table seeded it empty so the panel could fill
-- it; the owner then gave the one fact the site needed (`@KFAFightArena`), and
-- the `UC…` id below is the one YouTube itself reports for that handle. Seeding
-- the pair here means a fresh deploy shows the archive and the live page
-- working without anyone opening the panel first; the panel can still replace
-- it (it only ever UPDATEs this row).

UPDATE "youtube_channel"
   SET "handle" = 'KFAFightArena',
       "channel_id" = 'UCLLxN3B9zZoYy2d0KcNpARg',
       "updated_at" = now()
 WHERE "id" = 1
   AND "channel_id" IS NULL;