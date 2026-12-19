-- Connexion par code reçu par mail (15/12) : table neuve, vide à la création. Aucune ligne existante touchée, aucun tenant.
CREATE TABLE IF NOT EXISTS "hub_app"."connexion_codes" (
  "cle" TEXT NOT NULL,
  "code_empreinte" TEXT NOT NULL,
  "essais" INTEGER NOT NULL DEFAULT 0,
  "expire_le" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "connexion_codes_pkey" PRIMARY KEY ("cle")
);
