/**
 * Tâche hub-oidc : le Hub fournisseur OpenID Connect (docs/OIDC-FOURNISSEUR.md, VER-275). Même image que le Hub, groupe `stack`.
 *
 *   /oidc/*                      oidc-provider (émetteur https://app.veridian.site/oidc, derrière Traefik)
 *   POST /oidc-interne/deconnecter  appelé par le Hub (réseau du groupe seulement, signé) : sessions OIDC du compte détruites,
 *                                déconnexion back-channel à chaque client qui en a une, jetons révoqués.
 *
 * Variables : AUTH_SECRET, MCP_SIGNING_JWK, DATABASE_URL (rendues comme pour la tâche hub), OIDC_PORT (3300), OIDC_EMETTEUR,
 * OIDC_HUB_URL (Next sur le réseau du groupe), OIDC_HUB_PUBLIC (adresse publique du Hub, pour /login et /dashboard).
 */
import http from 'node:http';
import { pathToFileURL } from 'node:url';

import { cleSignature, clesCookies, deriver, INFO_CLIENTS, INFO_INTERNE, verifier } from './cles.mjs';
import { connexion, creerAdaptateur } from './adaptateur.mjs';
import { lireTrousseau } from './jetons.mjs';
import { creerClientHub } from './hub.mjs';
import { creerFournisseur } from './configuration.mjs';

const BOUCLE = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const CORPS_MAX = 4096;

function lireCorps(req) {
  return new Promise((ok, ko) => {
    let n = 0;
    const morceaux = [];
    req.on('data', (d) => {
      n += d.length;
      if (n > CORPS_MAX) { ko(new Error('corps trop grand')); req.destroy(); return; }
      morceaux.push(d);
    });
    req.on('end', () => ok(Buffer.concat(morceaux).toString('utf8')));
    req.on('error', ko);
  });
}

const json = (res, code, objet) => res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(objet));

export function creerServeur({ env = process.env, pool, schema, fetchImpl = fetch, fetchSortant, journal = console } = {}) {
  const emetteur = (env.OIDC_EMETTEUR || 'https://app.veridian.site/oidc').replace(/\/$/, '');
  const hubPublic = (env.OIDC_HUB_PUBLIC || new URL(emetteur).origin).replace(/\/$/, '');
  const cleInterne = deriver(env.AUTH_SECRET, INFO_INTERNE);
  const db = pool ? { pool, schema: schema ?? 'hub_app' } : connexion(env);
  const adaptateur = creerAdaptateur({ ...db, cleClients: deriver(env.AUTH_SECRET, INFO_CLIENTS), trousseau: lireTrousseau(env.JETONS_CLES), journal });
  // Lignes d'avant VER-290 ou d'une clé retirée de la tête du trousseau : converties dès le démarrage, puis à chaque purge.
  adaptateur.rechiffrer().catch((e) => journal.warn(`[oidc][jetons] rechiffrement au démarrage : ${e.message}`));
  const hub = creerClientHub({ base: (env.OIDC_HUB_URL || 'http://127.0.0.1:3000').replace(/\/$/, ''), cle: cleInterne, fetchImpl, journal });
  const { provider, politique } = creerFournisseur({
    emetteur, hubPublic, jwk: cleSignature(env.MCP_SIGNING_JWK), clesCookies: clesCookies(env.AUTH_SECRET), adaptateur, hub, journal, fetchSortant,
  });
  const rappel = provider.callback();
  const prefixe = new URL(emetteur).pathname;

  async function deconnecter(req, res) {
    if (!BOUCLE.has(req.socket.remoteAddress)) return json(res, 403, { erreur: 'reseau' });
    if (req.method !== 'POST') return json(res, 405, { erreur: 'methode' });
    let corps;
    try { corps = await lireCorps(req); } catch { return json(res, 413, { erreur: 'corps' }); }
    if (!verifier(cleInterne, corps, req.headers['x-oidc-interne-ts'], req.headers['x-oidc-interne-sig'])) {
      journal.warn('[oidc][interne] signature refusée');
      return json(res, 401, { erreur: 'signature' });
    }
    let id;
    try { id = JSON.parse(corps)?.hub_user_id; } catch { /* refus plus bas */ }
    if (typeof id !== 'string' || !id || id.length > 200) return json(res, 400, { erreur: 'hub_user_id' });
    try {
      const sessions = await adaptateur.sessionsDuCompte(id);
      const entrees = [];
      for (const s of sessions) for (const [clientId, a] of Object.entries(s.authorizations ?? {})) entrees.push({ clientId, sid: a?.sid, grantId: a?.grantId });
      // Un client qui n'a plus de session (jeton rafraîchi seul) est prévenu aussi, sans sid.
      const vus = new Set(entrees.map((e) => e.clientId));
      for (const clientId of await adaptateur.clientsDesJetons(id)) if (!vus.has(clientId)) entrees.push({ clientId });
      // D'abord oublier (sessions, autorisations, jetons) : c'est la coupure. Le Hub attend 3 s au plus : les envois back-channel
      // (2,5 s chacun au plus, en parallèle) ont 2 s pour finir avant la réponse, puis continuent seuls.
      await adaptateur.oublierCompte(id);
      const envoi = politique.deconnecterClients(provider, id, entrees);
      envoi.then((n) => journal.info?.(`[oidc][deconnexion] sessions=${sessions.length} clients=${entrees.length} backchannel=${n}`));
      const deconnexions = await Promise.race([envoi, new Promise((ok) => setTimeout(ok, 2_000, null).unref())]);
      return json(res, 200, { sessions: sessions.length, deconnexions, ...(deconnexions === null ? { envoi: 'en_cours' } : {}) });
    } catch (e) {
      journal.error(`[oidc][deconnexion] ${e.message}`);
      return json(res, 500, { erreur: 'interne' });
    }
  }

  const serveur = http.createServer((req, res) => {
    const url = req.url ?? '/';
    const chemin = url.split('?')[0];
    if (chemin === prefixe || chemin.startsWith(`${prefixe}/`)) {
      // Monté sous /oidc, comme un `app.use('/oidc', …)` : oidc-provider retrouve le préfixe par `req.originalUrl`.
      req.originalUrl = url;
      req.url = url.slice(prefixe.length) || '/';
      return rappel(req, res);
    }
    if (chemin === '/oidc-interne/deconnecter') {
      deconnecter(req, res).catch(() => { if (!res.headersSent) json(res, 500, { erreur: 'interne' }); });
      return;
    }
    json(res, 404, { erreur: 'introuvable' });
  });

  return { serveur, provider, politique, adaptateur, pool: db.pool };
}

async function principal() {
  const port = Number(process.env.OIDC_PORT || 3300);
  const { serveur, pool } = creerServeur();
  serveur.listen(port, '0.0.0.0', () => console.log(`[oidc] hub-oidc à l'écoute sur ${port}`));
  const arreter = () => {
    serveur.close(() => pool.end().finally(() => process.exit(0)));
    setTimeout(() => process.exit(0), 10_000).unref();
  };
  process.on('SIGTERM', arreter);
  process.on('SIGINT', arreter);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  principal().catch((e) => { console.error(`[oidc] démarrage impossible : ${e.message}`); process.exit(1); });
}
