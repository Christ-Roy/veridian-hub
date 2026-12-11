#!/usr/bin/env node
/**
 * veridian : connexion au Hub Veridian depuis un terminal (docs/CONTRAT-CLI.md §7). Node ≥ 20, sans dépendance.
 *
 *   veridian login            connexion (device flow : un code à saisir dans le navigateur)
 *   veridian whoami           la personne connectée
 *   veridian logout           révoque la connexion au Hub, puis efface le cache
 *   veridian jeton <app>      imprime un JWT d'app (RFC 8693) pour un script : TOKEN=$(veridian jeton notifuse)
 *   veridian --hub <url>      autre Hub (staging) : par défaut https://app.veridian.site
 *
 * Le cache est ~/.config/veridian/credentials.json (mode 600). Aucun jeton n'est écrit ailleurs, ni affiché hors `jeton`.
 */
import { spawn } from 'node:child_process';
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const CLIENT_ID = 'veridian-cli';
const HUB_DEFAUT = 'https://app.veridian.site';
const CACHE = join(homedir(), '.config', 'veridian', 'credentials.json');
const MARGE_MS = 60_000;
const GRANT_DEVICE = 'urn:ietf:params:oauth:grant-type:device_code';
const GRANT_ECHANGE = 'urn:ietf:params:oauth:grant-type:token-exchange';
const TYPE_ACCES = 'urn:ietf:params:oauth:token-type:access_token';

class Erreur extends Error {
  constructor(message, code = 1) {
    super(message);
    this.code = code;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function analyser(argv) {
  const opts = { hub: null };
  const reste = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--hub') {
      opts.hub = argv[++i];
    } else if (argv[i].startsWith('--hub=')) {
      opts.hub = argv[i].slice(6);
    } else {
      reste.push(argv[i]);
    }
  }
  return { opts, commande: reste[0], args: reste.slice(1) };
}

function hubDe(opts, cache) {
  const brut = opts.hub || process.env.VERIDIAN_HUB || cache?.hub || HUB_DEFAUT;
  let u;
  try {
    u = new URL(brut);
  } catch {
    throw new Erreur(`adresse du Hub illisible : ${brut}`, 2);
  }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) throw new Erreur('le Hub doit être en https', 2);
  return u.origin;
}

async function lireCache() {
  try {
    return JSON.parse(await readFile(CACHE, 'utf8'));
  } catch {
    return null;
  }
}

async function ecrireCache(c) {
  await mkdir(dirname(CACHE), { recursive: true, mode: 0o700 });
  await writeFile(CACHE, JSON.stringify(c, null, 2) + '\n', { mode: 0o600 });
  await chmod(CACHE, 0o600);
}

async function appeler(hub, chemin, params, jeton) {
  const entetes = { accept: 'application/json' };
  let corps;
  let methode = 'POST';
  if (params) {
    entetes['content-type'] = 'application/x-www-form-urlencoded';
    corps = new URLSearchParams(params);
  } else {
    methode = 'GET';
  }
  if (jeton) entetes.authorization = `Bearer ${jeton}`;
  let rep;
  try {
    rep = await fetch(`${hub}${chemin}`, { method: methode, headers: entetes, body: corps });
  } catch {
    throw new Erreur(`Hub injoignable : ${hub}`);
  }
  const texte = await rep.text();
  let json = {};
  try {
    json = texte ? JSON.parse(texte) : {};
  } catch {
    json = {};
  }
  return { ok: rep.ok, status: rep.status, json };
}

function ouvrirNavigateur(url) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '""', url] : [url];
  try {
    const p = spawn(cmd, args, { stdio: 'ignore', detached: true });
    p.on('error', () => {});
    p.unref();
  } catch {
    // Pas de navigateur disponible : l'adresse est déjà affichée.
  }
}

async function enregistrer(hub, rep) {
  const c = {
    hub,
    client_id: CLIENT_ID,
    access_token: rep.access_token,
    refresh_token: rep.refresh_token,
    access_expires_at: new Date(Date.now() + rep.expires_in * 1000).toISOString(),
    scope: rep.scope ?? 'veridian',
  };
  await ecrireCache(c);
  return c;
}

async function login(opts) {
  const hub = hubDe(opts, await lireCache());
  const d = await appeler(hub, '/api/oauth/device_authorization', { client_id: CLIENT_ID });
  if (!d.ok) throw new Erreur(d.json.error_description || d.json.error || 'demande de connexion refusée');
  console.log(`Ouvrez : ${d.json.verification_uri}`);
  console.log(`Code   : ${d.json.user_code}`);
  console.log(`Ou directement : ${d.json.verification_uri_complete}`);
  ouvrirNavigateur(d.json.verification_uri_complete);
  console.log('En attente de votre validation sur le Hub…');
  let intervalle = (d.json.interval ?? 5) * 1000;
  const fin = Date.now() + (d.json.expires_in ?? 600) * 1000;
  while (Date.now() < fin) {
    await sleep(intervalle);
    const r = await appeler(hub, '/api/oauth/token', { grant_type: GRANT_DEVICE, device_code: d.json.device_code, client_id: CLIENT_ID });
    if (r.ok) {
      const c = await enregistrer(hub, r.json);
      const moi = await appeler(hub, '/api/oauth/userinfo', null, c.access_token);
      console.log(`Connecté${moi.ok && moi.json.email ? ` en tant que ${moi.json.email}` : ''}.`);
      return;
    }
    const e = r.json.error;
    if (e === 'authorization_pending') continue;
    if (e === 'slow_down') {
      intervalle += 5000;
      continue;
    }
    if (e === 'access_denied') throw new Erreur('connexion refusée sur le Hub');
    if (e === 'expired_token') throw new Erreur('code expiré : relancez « veridian login »');
    throw new Erreur(r.json.error_description || e || 'connexion impossible');
  }
  throw new Erreur('code expiré : relancez « veridian login »');
}

/** Jeton d'accès valable, renouvelé par refresh si besoin (rotation : le nouveau remplace l'ancien dans le cache). */
async function jetonValable() {
  const c = await lireCache();
  if (!c?.access_token) throw new Erreur('non connecté : lancez « veridian login »');
  if (new Date(c.access_expires_at).getTime() - MARGE_MS > Date.now()) return c.access_token;
  const r = await appeler(c.hub, '/api/oauth/token', { grant_type: 'refresh_token', refresh_token: c.refresh_token, client_id: CLIENT_ID });
  if (!r.ok) throw new Erreur('session terminée : relancez « veridian login »');
  const nouveau = await enregistrer(c.hub, r.json);
  return nouveau.access_token;
}

async function whoami(opts) {
  const c = await lireCache();
  if (!c) throw new Erreur('non connecté : lancez « veridian login »');
  const jeton = await jetonValable();
  const r = await appeler(hubDe(opts, c), '/api/oauth/userinfo', null, jeton);
  if (!r.ok) throw new Erreur('session refusée : relancez « veridian login »');
  console.log(`${r.json.email}${r.json.nom ? ` (${r.json.nom})` : ''}`);
  for (const o of r.json.organisations ?? []) console.log(`  organisation : ${o}`);
}

async function logout() {
  const c = await lireCache();
  if (c?.refresh_token) {
    // RFC 7009 : révoquer le renouvellement coupe toute la connexion. Un échec réseau n'empêche pas d'effacer le cache.
    await appeler(c.hub, '/api/oauth/revoke', { token: c.refresh_token, client_id: CLIENT_ID }).catch(() => {});
  }
  await rm(CACHE, { force: true });
  console.log('Déconnecté.');
}

async function jeton(opts, app) {
  if (!app || !/^[a-z0-9_-]{1,64}$/.test(app)) throw new Erreur('usage : veridian jeton <app>', 2);
  const c = await lireCache();
  if (!c) throw new Erreur('non connecté : lancez « veridian login »');
  const sujet = await jetonValable();
  const r = await appeler(hubDe(opts, c), '/api/oauth/token', {
    grant_type: GRANT_ECHANGE,
    subject_token: sujet,
    subject_token_type: TYPE_ACCES,
    audience: app,
    client_id: CLIENT_ID,
  });
  if (!r.ok || !r.json.access_token) throw new Erreur(r.json.error_description || `accès à ${app} refusé`);
  process.stdout.write(`${r.json.access_token}\n`);
}

const AIDE = `veridian : connexion au Hub Veridian

  veridian login            connexion (device flow)
  veridian whoami           la personne connectée
  veridian logout           déconnexion (révoque au Hub)
  veridian jeton <app>      JWT d'app pour un script (ex. notifuse, crm, prospection)
  veridian --hub <url>      autre Hub (staging)
`;

async function principal() {
  const { opts, commande, args } = analyser(process.argv.slice(2));
  switch (commande) {
    case 'login':
      return login(opts);
    case 'whoami':
      return whoami(opts);
    case 'logout':
      return logout();
    case 'jeton':
      return jeton(opts, args[0]);
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      process.stdout.write(AIDE);
      return;
    default:
      throw new Erreur(`commande inconnue : ${commande}\n\n${AIDE}`, 2);
  }
}

principal().catch((err) => {
  if (err instanceof Erreur) {
    console.error(`veridian : ${err.message}`);
    process.exit(err.code);
  }
  console.error('veridian : erreur inattendue');
  process.exit(1);
});
