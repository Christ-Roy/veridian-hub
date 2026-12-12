-- Coffre clients (VER-284) : retrait des colonnes de secrets d'avant le Worker, après le repli retiré du code (12/12).
-- Les 36 secrets ont été migrés au Worker le 12/12 (relus identiques, colonne vidée) ; la preuve du dump de prod compte 0 valeur déchiffrable.
-- Ces trois colonnes ne portent plus que du vide ou une valeur sans effet : leur code de lecture et d'écriture est retiré dans le même commit.
-- Les colonnes qui portent une MARQUE de version (connexions_externes, fournisseur_connexions, connecteur_clients) ne sont PAS retirées ici :
-- la marque est le seul moyen de retrouver la version du secret au Worker. Leur sort fait l'objet d'une décision séparée (docs/COFFRE.md).

-- @safe: colonne vidée puis sans lecture depuis le commit de retrait du repli ; le secret est au Worker (migré 12/12, preuve à 0)
ALTER TABLE "hub_app"."ia_branchements" DROP COLUMN IF EXISTS "cle_scellee";

-- @safe: colonne vidée puis sans lecture depuis le commit de retrait du repli ; le secret OIDC est au Worker (migré 12/12, preuve à 0)
ALTER TABLE "hub_app"."tenant_idps" DROP COLUMN IF EXISTS "secret_chiffre";

-- @safe: colonne vidée puis sans lecture depuis le commit de retrait du repli ; le secret Standard Webhooks est au Worker (migré 12/12, preuve à 0)
ALTER TABLE "hub_app"."evenement_abonnements" DROP COLUMN IF EXISTS "secret_chiffre";
