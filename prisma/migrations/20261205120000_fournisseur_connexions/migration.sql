-- Connexions fournisseur par espace client (Microsoft Graph, mail). Additif : table neuve, vide à la création. Aucune ligne existante touchée.
CREATE TABLE IF NOT EXISTS "hub_app"."fournisseur_connexions" (
  "id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "fournisseur" TEXT NOT NULL,
  "compte_id" TEXT NOT NULL,
  "compte" TEXT,
  "etat" TEXT NOT NULL DEFAULT 'active',
  "refresh_chiffre" TEXT NOT NULL,
  "acces_chiffre" TEXT,
  "expire_le" TIMESTAMPTZ(6),
  "scopes" TEXT NOT NULL,
  "cree_le" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "maj_le" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "fournisseur_connexions_pkey" PRIMARY KEY ("id")
);
-- @safe: index unique sur table créée dans la même migration (vide) — lock instantané
CREATE UNIQUE INDEX IF NOT EXISTS "fournisseur_connexions_tenant_id_fournisseur_key" ON "hub_app"."fournisseur_connexions"("tenant_id", "fournisseur");
-- @safe: clé étrangère sur table créée dans la même migration (vide) — lock instantané
ALTER TABLE "hub_app"."fournisseur_connexions" ADD CONSTRAINT "fournisseur_connexions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "hub_app"."tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
