-- Icône du site visé par un outil d'organisation (adresse lue une fois à la pose du lien, chargée par le navigateur du membre).
-- Colonne facultative : les liens existants gardent l'icône de leur type jusqu'à leur prochaine pose.
ALTER TABLE "hub_app"."organisation_liens" ADD COLUMN IF NOT EXISTS "image_url" TEXT;
