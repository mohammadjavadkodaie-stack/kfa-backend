-- Stage 15: two owner seats, and no third.
--
-- The site is run by two owners. The second one is the emergency seat: a normal
-- OWNER row in every respect, marked by `is_emergency_owner`, that the operator
-- provisions once with `owner-seats provision --seat emergency`.
--
-- Four guarantees live here and nowhere else:
--   1. the seat column, defaulted to false so every existing row is untouched;
--   2. exactly one row per seat: the old "one owner overall" index is split in
--      two disjoint partial unique indexes, so a third owner is a unique
--      violation (23505);
--   3. an owner row can never be deleted, by any role;
--   4. a seat can never be moved and an owner row can never be demoted through a
--      raw UPDATE - the application refuses both earlier, this is the second
--      line of defence for a bug or a manual psql session.

ALTER TABLE "users" ADD COLUMN "is_emergency_owner" BOOLEAN NOT NULL DEFAULT false;

-- Split the single seat in two. Each predicate excludes the other, so one normal
-- owner and one emergency owner may coexist while a second row of either kind
-- violates its own index.
DROP INDEX IF EXISTS public."users_single_owner_key";

CREATE UNIQUE INDEX "users_primary_owner_key"
    ON public.users ((true))
    WHERE "role" = 'OWNER' AND "is_emergency_owner" IS FALSE;

CREATE UNIQUE INDEX "users_emergency_owner_key"
    ON public.users ((true))
    WHERE "role" = 'OWNER' AND "is_emergency_owner" IS TRUE;

-- An owner row is permanent, and its seat is fixed at provisioning time.
CREATE OR REPLACE FUNCTION public.kfa_users_protect_owner_seat()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $body$
BEGIN
    IF TG_OP = 'DELETE' AND OLD."role" = 'OWNER' THEN
        RAISE EXCEPTION 'owner account cannot be deleted'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF OLD."is_emergency_owner" IS DISTINCT FROM NEW."is_emergency_owner" THEN
            RAISE EXCEPTION 'owner seat cannot be moved'
                USING ERRCODE = 'insufficient_privilege';
        END IF;

        IF OLD."role" = 'OWNER' AND NEW."role" IS DISTINCT FROM 'OWNER' THEN
            RAISE EXCEPTION 'owner account cannot be demoted'
                USING ERRCODE = 'insufficient_privilege';
        END IF;
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;

    RETURN NEW;
END;
$body$;

DROP TRIGGER IF EXISTS "users_owner_seat_guard" ON "users";
CREATE TRIGGER "users_owner_seat_guard"
    BEFORE UPDATE OR DELETE ON "users"
    FOR EACH ROW EXECUTE FUNCTION public.kfa_users_protect_owner_seat();