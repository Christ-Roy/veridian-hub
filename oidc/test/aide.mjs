/**
 * Banc d'essai de hub-oidc : un vrai PostgreSQL éphémère (binaires officiels par embedded-postgres, schéma = la migration Prisma
 * du dépôt, jamais une copie), un faux Next qui répond à l'interface interne signée, un client OIDC écrit à la main (fetch), un
 * récepteur de déconnexion back-channel.
 */
import { createHash, createPublicKey, generateKeyPairSync, randomBytes, verify } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 16/12 : embedded-postgres pose `exit-hook` à son import. Ce crochet intercepte beforeExit, exit, SIGINT, SIGTERM et `message`, et
// appelle process.exit avec le code qu'il lit AVANT que node:test ait posé le sien : 9 tests rouges sortaient en code 0 en direct, et
// sous `node --test` le fichier sortait au hasard en code 1, ses sous-tests verts (12/12 au 15/12). Le banc arrête lui-même PostgreSQL
// (after → arreter) : ses crochets sont retirés, le code de sortie redevient celui de node:test.
const SORTIES = ['beforeExit', 'exit', 'SIGINT', 'SIGTERM', 'message'];
const avantImport = new Map(SORTIES.map((e) => [e, process.listeners(e)]));
const { default: EmbeddedPostgres } = await import('embedded-postgres');
for (const [e, avant] of avantImport) for (const f of process.listeners(e)) if (!avant.includes(f)) process.removeListener(e, f);
import pg from 'pg';

import { chiffrerSecret, deriver, INFO_CLIENTS, INFO_INTERNE, signer, verifier } from '../cles.mjs';
import { creerServeur } from '../serveur.mjs';

const ICI = path.dirname(fileURLToPath(import.meta.url));
export const EMETTEUR = 'https://app.veridian.site/oidc';
export const PUBLIC = 'https://app.veridian.site';
export const SECRET = 'secret-de-test-hub-oidc-0123456789abcdef';
/** Trousseau de test des jetons au repos (VER-290) : une clé fixe, jamais celle d'un environnement. */
export const JETONS_CLES = `t1:${Buffer.alloc(32, 7).toString('base64url')}`;

const ecouter = (serveur) => new Promise((ok) => serveur.listen(0, '127.0.0.1', () => ok(serveur.address().port)));
const fermer = (serveur) => new Promise((ok) => { serveur.closeAllConnections?.(); serveur.close(() => ok()); });

/** La migration Prisma du fournisseur OIDC, telle que la CI l'appliquera. */
function migrationOidc() {
  const dossier = process.env.OIDC_MIGRATIONS || path.join(ICI, '..', '..', 'prisma', 'migrations');
  const nom = readdirSync(dossier).find((d) => /oidc_fournisseur/.test(d));
  if (!nom) throw new Error('migration prisma oidc_fournisseur introuvable');
  return readFileSync(path.join(dossier, nom, 'migration.sql'), 'utf8');
}

/** Un port que le système déclare libre à l'instant (listen(0)), pas un tirage au hasard. */
function portLibre() {
  return new Promise((ok, ko) => {
    const s = net.createServer();
    s.once('error', ko);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });
}

/**
 * Postgres jetable. Pourquoi le port vient du système et qu'on réessaie (12/12) : le tirage au hasard dans 20000-40000 tombait,
 * sur nos runners (nœuds Nomad, ports dynamiques 20000-32000), sur un port déjà pris ; le `before` échouait et tout le fichier
 * sortait en échec sans aucun sous-test rouge (deux CI perdues le 12/12).
 */
export async function demarrerPg() {
  let dernier;
  for (let essai = 0; essai < 3; essai++) {
    const dir = mkdtempSync(path.join(tmpdir(), 'hub-oidc-pg-'));
    const port = await portLibre();
    const moteur = new EmbeddedPostgres({ databaseDir: dir, user: 'hub', password: 'hub', port, persistent: false, onLog: () => {}, onError: () => {} });
    try {
      await moteur.initialise();
      await moteur.start();
      return await finirPg(moteur, dir, port);
    } catch (err) {
      dernier = err;
      process.stderr.write(`[banc] PostgreSQL, essai ${essai + 1} sur 3 : ${err instanceof Error ? err.message : String(err)}\n`);
      await moteur.stop().catch(() => {});
      rmSync(dir, { recursive: true, force: true });
    }
  }
  throw dernier;
}

async function finirPg(moteur, dir, port) {
  await moteur.createDatabase('hub');
  const pool = new pg.Pool({ host: '127.0.0.1', port, user: 'hub', password: 'hub', database: 'hub', max: 5 });
  // 16/12, cause du rouge sans message de « Tests hub-oidc » (lue en CI une fois exit-hook retiré) : « Test hook "before" generated
  // asynchronous activity after the test ended […] terminating connection due to administrator command ». Un essai raté laissait son
  // pool ouvert ; l'arrêt de SON PostgreSQL envoyait 57P01 à une connexion que personne n'écoutait : exception non rattrapée, fichier
  // en code 1, sous-tests verts. Le pool écoute ses erreurs, et un essai raté le ferme avant de réessayer.
  pool.on('error', (e) => { if (e.code !== '57P01') process.stderr.write(`[banc][pg] ${e.message}\n`); });
  try {
    await pool.query('CREATE SCHEMA IF NOT EXISTS hub_app');
    await pool.query(migrationOidc());
  } catch (err) {
    await pool.end().catch(() => {});
    throw err;
  }
  return {
    pool,
    async arreter() {
      await pool.end();
      await moteur.stop();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Une JWK EC P-256 privée avec kid, forme de MCP_SIGNING_JWK. */
export function jwkDeTest() {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return { ...privateKey.export({ format: 'jwk' }), kid: `kid-test-${randomBytes(4).toString('hex')}` };
}

/**
 * Faux Next : `cookie: hub=<jeton>` → compte de `comptes[jeton]`. Vérifie la signature comme le vrai (401 sinon). `etat.mode` :
 * 'normal', 'panne' (500), 'hors_contrat' (200 illisible).
 */
export async function demarrerFauxNext({ secret = SECRET } = {}) {
  const cle = deriver(secret, INFO_INTERNE);
  const etat = { mode: 'normal', comptes: {}, supprimes: new Set(), appels: [] };
  const serveur = http.createServer((req, res) => {
    let corps = '';
    req.on('data', (d) => { corps += d; });
    req.on('end', () => {
      etat.appels.push({ chemin: req.url, cookie: req.headers.cookie ?? '' });
      const r = (code, objet) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(objet));
      if (!verifier(cle, corps, req.headers['x-oidc-interne-ts'], req.headers['x-oidc-interne-sig'])) return r(401, { erreur: 'signature' });
      if (etat.mode === 'panne') return r(500, { erreur: 'panne' });
      if (etat.mode === 'hors_contrat') return r(200, { connecte: true, hub_user_id: 42 });
      const j = JSON.parse(corps);
      if (req.url === '/api/oidc/interne/session') {
        const jeton = /(?:^|;\s*)hub=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
        const c = jeton && etat.comptes[jeton];
        if (!c || etat.supprimes.has(c.hub_user_id)) return r(200, { connecte: false });
        return r(200, { connecte: true, ...c, orgs_fermees: [] });
      }
      if (req.url === '/api/oidc/interne/compte') {
        const c = Object.values(etat.comptes).find((x) => x.hub_user_id === j.hub_user_id);
        if (!c || etat.supprimes.has(c.hub_user_id)) return r(200, { connecte: false });
        const { amr: _amr, ...sansAmr } = c;
        return r(200, { connecte: true, ...sansAmr, auth_time: null, orgs_fermees: [] });
      }
      r(404, {});
    });
  });
  const port = await ecouter(serveur);
  return { url: `http://127.0.0.1:${port}`, etat, arreter: () => fermer(serveur) };
}

/** Récepteur des déconnexions back-channel d'un client. */
export async function demarrerRecepteur() {
  const recus = [];
  const serveur = http.createServer((req, res) => {
    let corps = '';
    req.on('data', (d) => { corps += d; });
    req.on('end', () => { recus.push(new URLSearchParams(corps).get('logout_token')); res.writeHead(200).end(); });
  });
  const port = await ecouter(serveur);
  return { url: `http://127.0.0.1:${port}/backchannel`, recus, arreter: () => fermer(serveur) };
}

/** hub-oidc en vrai, sur un port local, branché au PostgreSQL et au faux Next. */
export async function demarrerOidc({ pool, hubUrl, jwk, secret = SECRET }) {
  const bavard = process.env.OIDC_TEST_JOURNAL === '1';
  const journal = { info: (m) => bavard && process.stderr.write(`${m}\n`), warn: (m) => bavard && process.stderr.write(`${m}\n`), error: (m) => process.stderr.write(`${m}\n`) };
  const env = { AUTH_SECRET: secret, JETONS_CLES, MCP_SIGNING_JWK: JSON.stringify(jwk), OIDC_EMETTEUR: EMETTEUR, OIDC_HUB_URL: hubUrl, OIDC_HUB_PUBLIC: PUBLIC };
  // Le récepteur back-channel est sur 127.0.0.1 : la protection SSRF d'oidc-provider (son dispatcher) est retirée ici seulement.
  const fetchSortant = (url, { dispatcher: _d, ...options }) => fetch(url, options);
  const { serveur, provider } = creerServeur({ env, pool, schema: 'hub_app', journal, fetchSortant });
  const port = await ecouter(serveur);
  return { base: `http://127.0.0.1:${port}`, provider, arreter: () => fermer(serveur) };
}

export async function inscrireClient(pool, { clientId, secret, redirect, backchannel = null, actif = true, cleSecret = SECRET }) {
  const chiffre = chiffrerSecret(deriver(cleSecret, INFO_CLIENTS), secret);
  await pool.query(
    `INSERT INTO hub_app.oidc_clients (client_id, secret_chiffre, app, redirect_uris, backchannel_logout_uri, actif, post_logout_redirect_uris)
     VALUES ($1, $2, 'analytics', $3, $4, $5, $6)`,
    [clientId, chiffre, [redirect], backchannel, actif, [`${redirect.replace(/\/[^/]*$/, '')}/apres-deconnexion`]],
  );
}

/**
 * Navigateur minimal : garde ses cookies, envoie les en-têtes que pose Traefik, ne suit aucune redirection. Une adresse publique
 * (https://app.veridian.site/oidc/…) est servie par l'instance locale.
 */
export function navigateur(base) {
  const pot = new Map();
  return {
    pot,
    async aller(url, { methode = 'GET', corps, entetes = {} } = {}) {
      const u = new URL(url, PUBLIC);
      const local = u.origin === PUBLIC ? `${base}${u.pathname}${u.search}` : u.href;
      const cookie = [...pot].map(([k, v]) => `${k}=${v}`).join('; ');
      const r = await fetch(local, {
        method: methode,
        redirect: 'manual',
        body: corps,
        headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'app.veridian.site', ...(cookie ? { cookie } : {}), ...entetes },
      });
      for (const c of r.headers.getSetCookie()) {
        const [paire, ...attributs] = c.split(';');
        const i = paire.indexOf('=');
        const nom = paire.slice(0, i).trim();
        const valeur = paire.slice(i + 1).trim();
        const expire = attributs.some((a) => /expires=Thu, 01 Jan 1970/i.test(a) || /max-age=0\b/i.test(a.trim()));
        if (expire || valeur === '') pot.delete(nom); else pot.set(nom, valeur);
      }
      return r;
    },
  };
}

export function pkce() {
  const verifieur = randomBytes(32).toString('base64url');
  return { verifieur, defi: createHash('sha256').update(verifieur).digest('base64url') };
}

export function urlAutorisation({ clientId, redirect, defi, prompt, sansPkce = false, nonce = 'n-1', state = 's-1' }) {
  const u = new URL(`${EMETTEUR}/auth`);
  u.searchParams.set('client_id', clientId);
  u.searchParams.set('redirect_uri', redirect);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', 'openid email profile veridian');
  u.searchParams.set('state', state);
  u.searchParams.set('nonce', nonce);
  if (!sansPkce) { u.searchParams.set('code_challenge', defi); u.searchParams.set('code_challenge_method', 'S256'); }
  if (prompt) u.searchParams.set('prompt', prompt);
  return u.href;
}

/** Paramètres de la redirection vers le client (code ou erreur), ou null si la réponse n'en est pas une. */
export function retourClient(r, redirect) {
  const loc = r.headers.get('location');
  if (r.status !== 303 && r.status !== 302) return null;
  if (!loc?.startsWith(redirect)) return null;
  return Object.fromEntries(new URL(loc).searchParams);
}

export async function echangerCode(oidcBase, { clientId, secret, code, redirect, verifieur }) {
  const r = await fetch(`${oidcBase}/oidc/token`, {
    method: 'POST',
    headers: {
      authorization: `Basic ${Buffer.from(`${encodeURIComponent(clientId)}:${encodeURIComponent(secret)}`).toString('base64')}`,
      'content-type': 'application/x-www-form-urlencoded',
      'x-forwarded-proto': 'https', 'x-forwarded-host': 'app.veridian.site',
    },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifieur }),
  });
  return { status: r.status, corps: await r.json() };
}

export async function rafraichir(oidcBase, { clientId, secret, refresh }) {
  const r = await fetch(`${oidcBase}/oidc/token`, {
    method: 'POST',
    headers: {
      authorization: `Basic ${Buffer.from(`${clientId}:${secret}`).toString('base64')}`,
      'content-type': 'application/x-www-form-urlencoded',
      'x-forwarded-proto': 'https', 'x-forwarded-host': 'app.veridian.site',
    },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh }),
  });
  return { status: r.status, corps: await r.json() };
}

/** Vérifie un JWT ES256 sur le JWKS publié par hub-oidc ; rend { tete, charge } ou lève. */
export async function verifierJwt(oidcBase, jeton) {
  const jwks = await (await fetch(`${oidcBase}/oidc/jwks`, { headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'app.veridian.site' } })).json();
  const [h, c, s] = jeton.split('.');
  const tete = JSON.parse(Buffer.from(h, 'base64url').toString());
  if (tete.alg !== 'ES256') throw new Error(`alg ${tete.alg}`);
  const jwk = jwks.keys.find((k) => k.kid === tete.kid);
  if (!jwk) throw new Error(`kid ${tete.kid} absent du JWKS`);
  if (jwk.d) throw new Error('le JWKS publie une clé privée');
  const ok = verify('sha256', Buffer.from(`${h}.${c}`), { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'));
  if (!ok) throw new Error('signature invalide');
  return { tete, charge: JSON.parse(Buffer.from(c, 'base64url').toString()) };
}

/** Appel signé de /oidc-interne/deconnecter (ce que fait le Hub). */
export async function deconnecterParLeHub(oidcBase, hubUserId, { secret = SECRET, sigFausse = false } = {}) {
  const corps = JSON.stringify({ hub_user_id: hubUserId });
  const entetes = signer(deriver(secret, INFO_INTERNE), corps);
  if (sigFausse) entetes['x-oidc-interne-sig'] = entetes['x-oidc-interne-sig'].replace(/^./, (c) => (c === '0' ? '1' : '0'));
  const r = await fetch(`${oidcBase}/oidc-interne/deconnecter`, { method: 'POST', headers: { 'content-type': 'application/json', ...entetes }, body: corps });
  return { status: r.status, corps: await r.json() };
}
