-- Fournisseur OIDC du Hub (VER-275, docs/OIDC-FOURNISSEUR.md « Stockage » et « Clients »). Additif : deux tables neuves, vides à la création. Existing tenants: aucune ligne existante touchée ; l'ancienne version ne lit pas ces tables et continue de tourner pendant la bascule.
CREATE TABLE IF NOT EXISTS "hub_app"."oidc_payloads" (
  "id" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "grant_id" TEXT,
  "user_code" TEXT,
  "uid" TEXT,
  "account_id" TEXT,
  "expires_at" TIMESTAMPTZ(3),
  "consumed_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "oidc_payloads_pkey" PRIMARY KEY ("type", "id")
);
-- @safe: index sur table créée dans la même migration (vide) — lock instantané
CREATE INDEX IF NOT EXISTS "oidc_payloads_grant_id_idx" ON "hub_app"."oidc_payloads"("grant_id");
-- @safe: index sur table créée dans la même migration (vide) — lock instantané
CREATE INDEX IF NOT EXISTS "oidc_payloads_uid_idx" ON "hub_app"."oidc_payloads"("uid");
-- @safe: index sur table créée dans la même migration (vide) — lock instantané
CREATE INDEX IF NOT EXISTS "oidc_payloads_user_code_idx" ON "hub_app"."oidc_payloads"("user_code");
-- @safe: index sur table créée dans la même migration (vide) — lock instantané
CREATE INDEX IF NOT EXISTS "oidc_payloads_account_id_idx" ON "hub_app"."oidc_payloads"("account_id");
-- @safe: index sur table créée dans la même migration (vide) — lock instantané
CREATE INDEX IF NOT EXISTS "oidc_payloads_expires_at_idx" ON "hub_app"."oidc_payloads"("expires_at");

CREATE TABLE IF NOT EXISTS "hub_app"."oidc_clients" (
  "client_id" TEXT NOT NULL,
  "secret_chiffre" TEXT NOT NULL,
  "app" TEXT NOT NULL,
  "redirect_uris" TEXT[],
  "post_logout_redirect_uris" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "backchannel_logout_uri" TEXT,
  "actif" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "secret_tourne_le" TIMESTAMPTZ(3),
  CONSTRAINT "oidc_clients_pkey" PRIMARY KEY ("client_id")
);
-- @safe: index sur table créée dans la même migration (vide) — lock instantané
CREATE INDEX IF NOT EXISTS "oidc_clients_app_idx" ON "hub_app"."oidc_clients"("app");
