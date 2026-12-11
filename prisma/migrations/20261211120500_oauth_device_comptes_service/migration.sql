-- Device flow des CLI, comptes de service d'organisation, client public veridian-cli. Additif : tables neuves, vides à la création. Existing tenants: aucune donnée touchée.
CREATE TABLE IF NOT EXISTS "hub_app"."oauth_device_codes" (
  "device_hash" TEXT NOT NULL,
  "user_code_hash" TEXT NOT NULL,
  "client_id" TEXT NOT NULL,
  "scope" TEXT NOT NULL,
  "resource" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "hub_user_id" TEXT,
  "orgs" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "services" BOOLEAN NOT NULL DEFAULT false,
  "interval_s" INTEGER NOT NULL DEFAULT 5,
  "last_poll_at" TIMESTAMPTZ(6),
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "oauth_device_codes_pkey" PRIMARY KEY ("device_hash")
);
-- @safe: table créée dans la même migration (vide)
CREATE UNIQUE INDEX IF NOT EXISTS "oauth_device_codes_user_code_hash_key" ON "hub_app"."oauth_device_codes"("user_code_hash");
CREATE INDEX IF NOT EXISTS "oauth_device_codes_expires_at_idx" ON "hub_app"."oauth_device_codes"("expires_at");

CREATE TABLE IF NOT EXISTS "hub_app"."oauth_service_accounts" (
  "id" UUID NOT NULL,
  "tenant_id" UUID,
  "nom" TEXT NOT NULL,
  "client_id" TEXT NOT NULL,
  "secret_hash" TEXT NOT NULL,
  "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "cree_par" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revoked_at" TIMESTAMPTZ(6),
  "last_used_at" TIMESTAMPTZ(6),
  CONSTRAINT "oauth_service_accounts_pkey" PRIMARY KEY ("id")
);
-- @safe: table créée dans la même migration (vide)
CREATE UNIQUE INDEX IF NOT EXISTS "oauth_service_accounts_client_id_key" ON "hub_app"."oauth_service_accounts"("client_id");
CREATE INDEX IF NOT EXISTS "oauth_service_accounts_tenant_id_idx" ON "hub_app"."oauth_service_accounts"("tenant_id");

CREATE TABLE IF NOT EXISTS "hub_app"."oauth_service_tokens" (
  "token_hash" TEXT NOT NULL,
  "compte_id" UUID NOT NULL,
  "scope" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "oauth_service_tokens_pkey" PRIMARY KEY ("token_hash")
);
-- @safe: table créée dans la même migration (vide)
CREATE INDEX IF NOT EXISTS "oauth_service_tokens_compte_id_idx" ON "hub_app"."oauth_service_tokens"("compte_id");
CREATE INDEX IF NOT EXISTS "oauth_service_tokens_expires_at_idx" ON "hub_app"."oauth_service_tokens"("expires_at");

-- Client public pré-enregistré pour la CLI (pas de secret, pas d'adresse de retour : device flow).
INSERT INTO "hub_app"."oauth_clients" ("id", "client_id", "name", "redirect_uris", "created_at")
VALUES (gen_random_uuid(), 'veridian-cli', 'CLI Veridian', ARRAY[]::TEXT[], CURRENT_TIMESTAMP)
ON CONFLICT ("client_id") DO NOTHING;
