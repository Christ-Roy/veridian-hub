-- Coffre d'organisation (VER-284) : additif, table neuve, vide à la création. Aucune ligne existante touchée ;
-- les clés d'IA et les jetons des connecteurs restent où ils sont (pas de migration forcée, docs/COFFRE.md).
CREATE TABLE IF NOT EXISTS "hub_app"."coffre_secrets" (
  "id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "nom" TEXT NOT NULL,
  "genre" TEXT NOT NULL,
  "app" TEXT,
  "scelle" TEXT NOT NULL,
  "empreinte" TEXT NOT NULL,
  "fin" TEXT NOT NULL,
  "cree_le" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "tourne_le" TIMESTAMPTZ(6),
  "dernier_usage" TIMESTAMPTZ(6),
  "auteur" TEXT NOT NULL,
  CONSTRAINT "coffre_secrets_pkey" PRIMARY KEY ("id")
);
-- @safe: index unique sur table créée dans la même migration (vide) — lock instantané
CREATE UNIQUE INDEX IF NOT EXISTS "coffre_secrets_tenant_id_nom_key" ON "hub_app"."coffre_secrets"("tenant_id", "nom");
-- @safe: index sur table créée dans la même migration (vide) — lock instantané
CREATE INDEX IF NOT EXISTS "coffre_secrets_tenant_id_app_idx" ON "hub_app"."coffre_secrets"("tenant_id", "app");
-- @safe: clé étrangère sur table créée dans la même migration (vide) — lock instantané
ALTER TABLE "hub_app"."coffre_secrets" ADD CONSTRAINT "coffre_secrets_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "hub_app"."tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
