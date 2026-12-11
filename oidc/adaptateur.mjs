/**
 * Adaptateur PostgreSQL d'oidc-provider sur pg-saas (base hub, schéma hub_app ; docs/OIDC-FOURNISSEUR.md, « Stockage », figé).
 *
 * - Un modèle par `type` dans `oidc_payloads` (clé primaire (type, id)). Une ligne expirée n'est jamais rendue, et la tâche la purge
 *   elle-même, au plus une fois par heure, à l'occasion d'une écriture (aucun cron).
 * - Le modèle `Client` lit `oidc_clients` (inscrits par l'admin du Hub seulement) : un client inactif, inconnu ou dont le secret ne
 *   se déchiffre pas n'existe pas. Aucune écriture de client ici (pas d'inscription dynamique).
 */
import pg from 'pg';

import { dechiffrerSecret } from './cles.mjs';

const PURGE_MS = 3_600_000;
const IDENT = /^[a-z_][a-z0-9_]*$/;

/** Pool et schéma depuis DATABASE_URL (forme du job : `postgresql://u:p@h:port/base?schema=hub_app`). */
export function connexion(env = process.env) {
  const brut = env.DATABASE_URL;
  if (!brut) throw new Error('DATABASE_URL absente : la tâche hub-oidc ne démarre pas');
  const u = new URL(brut);
  const schema = env.HUB_DATABASE_SCHEMA || u.searchParams.get('schema') || 'hub_app';
  if (!IDENT.test(schema)) throw new Error('schéma de base invalide');
  const pool = new pg.Pool({
    host: u.hostname,
    port: Number(u.port || 5432),
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: decodeURIComponent(u.pathname.slice(1)),
    max: Number(env.OIDC_PG_MAX || 5),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 5_000,
    application_name: 'hub-oidc',
  });
  pool.on('error', (e) => console.error(`[oidc][pg] ${e.message}`));
  return { pool, schema };
}

export function creerAdaptateur({ pool, schema, cleClients, journal = console }) {
  if (!IDENT.test(schema)) throw new Error('schéma de base invalide');
  const T = `"${schema}".oidc_payloads`;
  const C = `"${schema}".oidc_clients`;
  let dernierePurge = 0;

  function purger() {
    if (Date.now() - dernierePurge < PURGE_MS) return;
    dernierePurge = Date.now();
    pool.query(`DELETE FROM ${T} WHERE ctid IN (SELECT ctid FROM ${T} WHERE expires_at < now() LIMIT 10000)`)
      .then((r) => { if (r.rowCount) journal.info?.(`[oidc][purge] ${r.rowCount} lignes expirées retirées`); })
      .catch((e) => journal.warn(`[oidc][purge] ${e.message}`));
  }

  const rendre = (ligne) => (ligne ? { ...ligne.payload, ...(ligne.consumed_at ? { consumed: true } : {}) } : undefined);

  class AdaptateurClient {
    async find(id) {
      const { rows } = await pool.query(
        `SELECT client_id, secret_chiffre, app, redirect_uris, post_logout_redirect_uris, backchannel_logout_uri FROM ${C} WHERE client_id = $1 AND actif`,
        [id],
      );
      const c = rows[0];
      if (!c) return undefined;
      const secret = dechiffrerSecret(cleClients, c.secret_chiffre);
      if (!secret) {
        journal.warn(`[oidc][client] ${c.client_id} : secret illisible (AUTH_SECRET changé ? réémettre par hub oidc-client rotate), refusé`);
        return undefined;
      }
      return {
        client_id: c.client_id,
        client_secret: secret,
        client_name: c.app,
        application_type: 'web',
        redirect_uris: c.redirect_uris ?? [],
        post_logout_redirect_uris: c.post_logout_redirect_uris ?? [],
        ...(c.backchannel_logout_uri ? { backchannel_logout_uri: c.backchannel_logout_uri, backchannel_logout_session_required: true } : {}),
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'client_secret_basic',
        id_token_signed_response_alg: 'ES256',
        require_auth_time: true,
      };
    }

    async upsert() { throw new Error('inscription dynamique fermée'); }
    async destroy() { throw new Error('inscription dynamique fermée'); }
  }

  class AdaptateurPostgres {
    constructor(type) {
      this.type = type;
    }

    async upsert(id, payload, expiresIn) {
      await pool.query(
        `INSERT INTO ${T} (id, type, payload, grant_id, user_code, uid, account_id, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $8::int IS NULL THEN NULL ELSE now() + make_interval(secs => $8::int) END)
         ON CONFLICT (type, id) DO UPDATE SET payload = EXCLUDED.payload, grant_id = EXCLUDED.grant_id, user_code = EXCLUDED.user_code,
           uid = EXCLUDED.uid, account_id = EXCLUDED.account_id, expires_at = EXCLUDED.expires_at`,
        [id, this.type, payload, payload.grantId ?? null, payload.userCode ?? null, payload.uid ?? null, payload.accountId ?? null,
          Number.isFinite(expiresIn) ? Math.ceil(expiresIn) : null],
      );
      purger();
    }

    async #une(colonne, valeur) {
      const { rows } = await pool.query(
        `SELECT payload, consumed_at FROM ${T} WHERE type = $1 AND ${colonne} = $2 AND (expires_at IS NULL OR expires_at > now()) LIMIT 1`,
        [this.type, valeur],
      );
      return rendre(rows[0]);
    }

    find(id) { return this.#une('id', id); }
    findByUid(uid) { return this.#une('uid', uid); }
    findByUserCode(userCode) { return this.#une('user_code', userCode); }

    async consume(id) {
      await pool.query(`UPDATE ${T} SET consumed_at = now() WHERE type = $1 AND id = $2`, [this.type, id]);
    }

    async destroy(id) {
      await pool.query(`DELETE FROM ${T} WHERE type = $1 AND id = $2`, [this.type, id]);
    }

    async revokeByGrantId(grantId) {
      await pool.query(`DELETE FROM ${T} WHERE type = $1 AND grant_id = $2`, [this.type, grantId]);
    }
  }

  return {
    /** Fabrique passée à oidc-provider (`adapter`). */
    Adaptateur: function Adaptateur(type) {
      return type === 'Client' ? new AdaptateurClient() : new AdaptateurPostgres(type);
    },
    /** Les sessions OIDC vivantes d'un compte (déconnexion demandée par le Hub). */
    async sessionsDuCompte(accountId) {
      const { rows } = await pool.query(
        `SELECT payload FROM ${T} WHERE type = 'Session' AND account_id = $1 AND (expires_at IS NULL OR expires_at > now())`,
        [accountId],
      );
      return rows.map((r) => r.payload);
    },
    /** Les autorisations encore vivantes d'un compte, par client (déconnexion hors session : jetons rafraîchis seuls). */
    async clientsDesJetons(accountId) {
      const { rows } = await pool.query(
        `SELECT DISTINCT payload->>'clientId' AS client_id FROM ${T}
         WHERE type IN ('Grant', 'RefreshToken') AND account_id = $1 AND (expires_at IS NULL OR expires_at > now())`,
        [accountId],
      );
      return rows.map((r) => r.client_id).filter(Boolean);
    },
    /** Une autorisation et tout ce qui en est né (codes, jetons d'accès, jetons rafraîchis). */
    async revoquerAutorisation(grantId) {
      await pool.query(`DELETE FROM ${T} WHERE grant_id = $1 OR (type = 'Grant' AND id = $1)`, [grantId]);
    },
    /** Tout ce que la tâche garde d'un compte (sessions, autorisations, codes, jetons) disparaît. */
    async oublierCompte(accountId) {
      const r = await pool.query(`DELETE FROM ${T} WHERE account_id = $1`, [accountId]);
      return r.rowCount;
    },
  };
}
