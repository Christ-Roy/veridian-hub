-- Sessions du Hub déconnectées (12/12) : table neuve, vide à la création. Aucune ligne existante touchée.
CREATE TABLE IF NOT EXISTS "hub_app"."sessions_revoquees" (
  "sid" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "revoquee_le" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expire_le" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "sessions_revoquees_pkey" PRIMARY KEY ("sid")
);
-- @safe: index sur table créée dans la même migration (vide) — lock instantané
CREATE INDEX IF NOT EXISTS "sessions_revoquees_expire_le_idx" ON "hub_app"."sessions_revoquees"("expire_le");
