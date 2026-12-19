/**
 * Adaptateur PostgreSQL d'oidc-provider sur pg-saas (base hub, schéma hub_app ; docs/OIDC-FOURNISSEUR.md, « Stockage », figé).
 *
 * - Un modèle par `type` dans `oidc_payloads` (clé primaire (type, id)). Une ligne expirée n'est jamais rendue, et la tâche la purge
 *   elle-même, au plus une fois par heure, à l'occasion d'une écriture (aucun cron).
 * - Le modèle `Client` lit `oidc_clients` (inscrits par l'admin du Hub seulement) : un client inactif, inconnu ou dont le secret ne
 *   se déchiffre pas n'existe pas. Aucune écriture de client ici (pas d'inscription dynamique).
 * - Jetons chiffrés au repos (VER-290, ./jetons.mjs) : la colonne `id` d'un modèle porteur (jeton d'accès, jeton rafraîchi, code,
 *   session, interaction…) ne garde que l'EMPREINTE du jeton ; `payload` ne garde que `{ j: scellé, clientId }`, le scellé portant
 *   `{ id, p }` (l'identifiant en clair, pour la rotation, et le contenu d'oidc-provider), lié à sa ligne par les données associées.
 *   `Grant` garde son identifiant (non porteur : il relie les jetons d'une autorisation), son contenu est scellé aussi.
 *   Une ligne d'avant VER-290 reste lisible le temps que `rechiffrer` (au démarrage, puis à chaque purge) la convertisse.
 */
import pg from 'pg';

import { dechiffrerSecret } from './cles.mjs';
import { cleDe, empreinte, empreintes, estScelle, ouvrir, sceller } from './jetons.mjs';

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

export function creerAdaptateur({ pool, schema, cleClients, trousseau, journal = console }) {
  if (!IDENT.test(schema)) throw new Error('schéma de base invalide');
  if (!trousseau?.active) throw new Error('JETONS_CLES absente : la tâche hub-oidc ne démarre pas (aucun jeton en clair en base)');
  const T = `"${schema}".oidc_payloads`;
  const C = `"${schema}".oidc_clients`;
  let dernierePurge = 0;

  /** Grant n'est pas porteur : son identifiant reste en clair, les autres ne sont gardés qu'en empreinte. */
  const porteur = (type) => type !== 'Grant';
  const idStocke = (type, id) => (porteur(type) ? empreinte(trousseau, id, `oidc|${type}`) : id);
  const idsCherches = (type, id) => (porteur(type) ? empreintes(trousseau, id, `oidc|${type}`) : [id]);
  const contexte = (type, idS) => `oidc_payloads|${type}|${idS}`;
  const envelopper = (type, idS, id, payload) => ({
    j: sceller(trousseau, JSON.stringify({ id, p: payload }), contexte(type, idS)),
    ...(typeof payload?.clientId === 'string' ? { clientId: payload.clientId } : {}),
  });
  /** `{ id, p }` d'une ligne, scellée ou d'avant VER-290 ; une ligne illisible (clé retirée, ligne déplacée) n'existe pas. */
  function deballer(type, ligne) {
    if (!estScelle(ligne.payload?.j)) return { id: ligne.id, p: ligne.payload };
    try {
      return JSON.parse(ouvrir(trousseau, ligne.payload.j, contexte(type, ligne.id)));
    } catch (e) {
      journal.warn(`[oidc][jetons] ligne ${type} illisible, ignorée : ${e.message}`);
      return null;
    }
  }

  /**
   * Convertit les lignes d'avant VER-290 et celles d'une clé qui n'est plus la première du trousseau (rotation). Chaque mise à jour
   * compare la ligne lue : une écriture concurrente gagne. Rend le nombre de lignes converties.
   */
  async function rechiffrer(lot = 500) {
    const { rows } = await pool.query(
      `SELECT type, id, payload FROM ${T} WHERE NOT (payload ? 'j') OR split_part(payload->>'j', '.', 2) <> $1 LIMIT $2`,
      [trousseau.active.id, lot],
    );
    let n = 0;
    for (const l of rows) {
      const x = deballer(l.type, l);
      if (!x) {
        // Clé connue mais scellé illisible : ligne altérée ou déplacée, inutilisable, retirée. Clé inconnue : gardée (clé retirée trop tôt ?).
        if (trousseau.cles.some((c) => c.id === cleDe(l.payload.j))) await pool.query(`DELETE FROM ${T} WHERE type = $1 AND id = $2 AND payload = $3`, [l.type, l.id, l.payload]);
        continue;
      }
      const idS = idStocke(l.type, x.id);
      try {
        const r = await pool.query(`UPDATE ${T} SET id = $1, payload = $2 WHERE type = $3 AND id = $4 AND payload = $5`,
          [idS, envelopper(l.type, idS, x.id, x.p), l.type, l.id, l.payload]);
        n += r.rowCount;
      } catch (e) {
        if (e.code !== '23505') throw e;
        await pool.query(`DELETE FROM ${T} WHERE type = $1 AND id = $2 AND payload = $3`, [l.type, l.id, l.payload]);
      }
    }
    if (n) journal.info?.(`[oidc][jetons] ${n} ligne(s) rechiffrée(s) sous la clé ${trousseau.active.id}`);
    return n;
  }

  function purger() {
    if (Date.now() - dernierePurge < PURGE_MS) return;
    dernierePurge = Date.now();
    pool.query(`DELETE FROM ${T} WHERE ctid IN (SELECT ctid FROM ${T} WHERE expires_at < now() LIMIT 10000)`)
      .then((r) => { if (r.rowCount) journal.info?.(`[oidc][purge] ${r.rowCount} lignes expirées retirées`); })
      .then(() => rechiffrer())
      .catch((e) => journal.warn(`[oidc][purge] ${e.message}`));
  }

  const rendre = (type, ligne, idDemande) => {
    if (!ligne) return undefined;
    const x = deballer(type, ligne);
    if (!x || (idDemande !== undefined && x.id !== idDemande)) return undefined;
    return { ...x.p, ...(ligne.consumed_at ? { consumed: true } : {}) };
  };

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
      const idS = idStocke(this.type, id);
      if (idS !== id) await pool.query(`DELETE FROM ${T} WHERE type = $1 AND id = $2 AND NOT (payload ? 'j')`, [this.type, id]);
      await pool.query(
        `INSERT INTO ${T} (id, type, payload, grant_id, user_code, uid, account_id, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $8::int IS NULL THEN NULL ELSE now() + make_interval(secs => $8::int) END)
         ON CONFLICT (type, id) DO UPDATE SET payload = EXCLUDED.payload, grant_id = EXCLUDED.grant_id, user_code = EXCLUDED.user_code,
           uid = EXCLUDED.uid, account_id = EXCLUDED.account_id, expires_at = EXCLUDED.expires_at`,
        [idS, this.type, envelopper(this.type, idS, id, payload), payload.grantId ?? null, payload.userCode ?? null, payload.uid ?? null, payload.accountId ?? null,
          Number.isFinite(expiresIn) ? Math.ceil(expiresIn) : null],
      );
      purger();
    }

    /** L'identifiant sous chaque clé du trousseau, ou la ligne d'avant VER-290 (identifiant en clair, contenu non scellé). */
    #parId(id) {
      return { clause: `(id = ANY($2) OR (id = $3 AND NOT (payload ? 'j')))`, params: [idsCherches(this.type, id), id] };
    }

    async find(id) {
      const { clause, params } = this.#parId(id);
      const { rows } = await pool.query(
        `SELECT id, payload, consumed_at FROM ${T} WHERE type = $1 AND ${clause} AND (expires_at IS NULL OR expires_at > now()) LIMIT 1`,
        [this.type, ...params],
      );
      return rendre(this.type, rows[0], id);
    }

    async #une(colonne, valeur) {
      const { rows } = await pool.query(
        `SELECT id, payload, consumed_at FROM ${T} WHERE type = $1 AND ${colonne} = $2 AND (expires_at IS NULL OR expires_at > now()) LIMIT 1`,
        [this.type, valeur],
      );
      return rendre(this.type, rows[0]);
    }

    findByUid(uid) { return this.#une('uid', uid); }
    findByUserCode(userCode) { return this.#une('user_code', userCode); }

    async consume(id) {
      const { clause, params } = this.#parId(id);
      await pool.query(`UPDATE ${T} SET consumed_at = now() WHERE type = $1 AND ${clause}`, [this.type, ...params]);
    }

    async destroy(id) {
      const { clause, params } = this.#parId(id);
      await pool.query(`DELETE FROM ${T} WHERE type = $1 AND ${clause}`, [this.type, ...params]);
    }

    async revokeByGrantId(grantId) {
      await pool.query(`DELETE FROM ${T} WHERE type = $1 AND grant_id = $2`, [this.type, grantId]);
    }
  }

  return {
    rechiffrer,
    /** Fabrique passée à oidc-provider (`adapter`). */
    Adaptateur: function Adaptateur(type) {
      return type === 'Client' ? new AdaptateurClient() : new AdaptateurPostgres(type);
    },
    /** Les sessions OIDC vivantes d'un compte (déconnexion demandée par le Hub). */
    async sessionsDuCompte(accountId) {
      const { rows } = await pool.query(
        `SELECT id, payload FROM ${T} WHERE type = 'Session' AND account_id = $1 AND (expires_at IS NULL OR expires_at > now())`,
        [accountId],
      );
      return rows.map((r) => deballer('Session', r)?.p).filter(Boolean);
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
