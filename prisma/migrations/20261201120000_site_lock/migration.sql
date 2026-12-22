-- CreateTable
CREATE TABLE "site_state" (
    "id" INTEGER NOT NULL,
    "locked" BOOLEAN NOT NULL DEFAULT false,
    "locked_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "site_state_pkey" PRIMARY KEY ("id")
);

-- Stage 12.4b: the switch is a singleton, not a queue of states.
ALTER TABLE "site_state" ADD CONSTRAINT "site_state_singleton_check" CHECK (id = 1);

-- The only row, seeded here because the runtime role may not insert one.
INSERT INTO site_state (id, locked, updated_at) VALUES (1, false, now());
