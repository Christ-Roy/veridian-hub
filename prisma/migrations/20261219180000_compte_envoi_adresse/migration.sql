-- VER-296 : adresse de la boîte Gmail reliée pour l'envoi, et l'organisation qui l'a reliée. Colonnes facultatives, rien de réécrit.
ALTER TABLE "hub_app"."accounts" ADD COLUMN IF NOT EXISTS "mail_address" TEXT;
ALTER TABLE "hub_app"."accounts" ADD COLUMN IF NOT EXISTS "mail_tenant_id" TEXT;
-- Le plafond journalier de Gmail se compte par boîte : la boîte qui a envoyé chaque message.
ALTER TABLE "hub_app"."mail_events" ADD COLUMN IF NOT EXISTS "account_id" TEXT;
CREATE INDEX IF NOT EXISTS "mail_events_account_id_sent_at_idx" ON "hub_app"."mail_events" ("account_id", "sent_at");
