-- Outils d'une organisation hors Veridian (ERP, Stripe, webmail…), affichés dans son menu. Additif : table neuve, vide à la création. Aucune ligne existante touchée.
CREATE TABLE IF NOT EXISTS "hub_app"."organisation_liens" (
  "id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "nom" TEXT NOT NULL,
  "url" TEXT NOT NULL,
  "description" TEXT,
  "icone" TEXT NOT NULL DEFAULT 'autre',
  "acces" TEXT NOT NULL DEFAULT 'tous',
  "ordre" INTEGER NOT NULL DEFAULT 0,
  "pose_par" TEXT NOT NULL,
  "pose_le" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "organisation_liens_pkey" PRIMARY KEY ("id")
);
-- @safe: index sur table créée dans la même migration (vide) — lock instantané
CREATE INDEX IF NOT EXISTS "organisation_liens_tenant_id_idx" ON "hub_app"."organisation_liens"("tenant_id");
