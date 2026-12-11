// Atelier « Mon IA » (docs/MON-IA.md) : fait tourner le binaire officiel Claude Code pour chaque client, connecté
// avec son propre abonnement. Un atelier par tenant, né du clic « Connecter Claude » de l'utilisateur (dispatch du job
// paramétré `hub-atelier`, méta `tenant`), même image que le Hub, autre point d'entrée.
//
// ═══ LE CADRE DE ROBERT (29/11/2026), gravé ici et éprouvé par les tests ═══
// « anthropic est claire je peux utilise claude dans mon saas avec l'abo de mes user si je touche pas au harnais et si
//   c'est le user qui est a l'initiative et pas l'app »
//   (a) Binaire officiel NON MODIFIÉ : au démarrage, l'atelier vérifie le paquet, la version et l'empreinte SHA-256 du
//       binaire `claude` installé par l'image (BINAIRE_ATTENDU, regles.mjs) ; un écart et il ne sert rien (503).
//   (b) Connexion par l'UTILISATEUR SEUL : aucun jeton d'abonnement fourni par nous ; seul `claude auth login`, dont il
//       ouvre lui-même la page chez Anthropic et recolle le code. Nous ne lisons jamais son jeton.
//   (c) Chaque message vient d'une ACTION DE L'UTILISATEUR : `/tour` exige un jeton d'intention signé par le Hub (60 s,
//       jti à usage unique, lié à l'utilisateur, à l'espace et à la session), émis seulement dans une requête d'utilisateur.
//   (d) JAMAIS de tâche de fond ni d'automatisme de l'app sur l'abonnement : aucun minuteur, cron ni appel `/tour` hors
//       d'une requête d'utilisateur. Le test de contrat `__tests__/contrat/atelier-initiative.test.ts` liste les seuls
//       points d'appel de `/tour` au Hub et l'absence de minuteur ici ; il échoue si un nouveau apparaît.
// ═══════════════════════════════════════════════════════════════════════════
//
// Seul le Hub lui parle (signature HMAC, ATELIER_SECRET, anti-rejeu). Il n'a aucun secret de la flotte. Le binaire :
//   - n'a aucun outil intégré (`tools: []`) : ni shell, ni fichiers, ni web ;
//   - ne lit aucun réglage sur le disque, ni les connecteurs claude.ai du client ;
//   - n'a que nos trois outils, définis ici et relayés au Hub, qui impose l'espace de la conversation ;
//   - ne joue une écriture qu'après « Autoriser » dans la fenêtre du client.
// L'atelier prend fin par `POST /fermer` (signé) : le Hub n'a pas le droit d'arrêter un job, l'atelier sort en 0.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rm } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

import { createSdkMcpServer, query, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';

import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { networkInterfaces } from 'node:os';

import { autoriserOutilApp, creerTour, definitionsOutils, estOutilApp, nomDeLApp, outilsValides } from './outils-app.mjs';
import { adresseDeConnexion, clientAdmis, codeValide, controleur, dossierClient, environnementBinaire, optionsBinaire, repondre, signer, surReseauAtelier, cheminBinaire, tenantDeLAtelier, verifierBinaire, espacePlein, mesureurDossier, quotaAtelierMo, TOURS_SIMULTANES } from './regles.mjs';

const PORT = Number(process.env.ATELIER_PORT || 3100);
const RACINE = process.env.ATELIER_DONNEES || '/donnees';
const SECRET = process.env.ATELIER_SECRET || '';
import { readFileSync } from 'node:fs';
/** Adresses internes du Hub, relues à chaque appel dans le fichier tenu par Nomad (bleu-vert : plusieurs lignes). */
function adressesHub() {
  try {
    const l = readFileSync(process.env.ATELIER_HUB_URL_FICHIER || '', 'utf8').split('\n').map((x) => x.trim()).filter(Boolean);
    if (l.length) return l;
  } catch {
    /* pas de fichier : adresse fixe */
  }
  return [(process.env.ATELIER_HUB_URL || 'https://app.veridian.site').replace(/\/+$/, '')];
}
// Le binaire ne sort que par le proxy à liste blanche de la tâche voisine (atelier/proxy.mjs).
const PROXY = process.env.ATELIER_PROXY || '';
const reseau = PROXY ? { HTTPS_PROXY: PROXY, HTTP_PROXY: PROXY } : {};
let toursEnCours = 0;
// Le binaire officiel embarqué par le SDK, résolu comme le SDK le fait (jamais par le PATH, où il n'est pas).
const BINAIRE = process.env.ATELIER_BINAIRE || cheminBinaire(createRequire(import.meta.url).resolve, existsSync) || undefined;
// Cadre (a) : vérifié une fois au démarrage, avant d'écouter. Non conforme : l'atelier répond 503 à tout, santé comprise.
const CONFORMITE = await verifierBinaire(BINAIRE);
const ATTENTE_APPROBATION_MS = 5 * 60_000;
// Quota du dossier, fixé au dispatch (Meta quota_mo → ATELIER_QUOTA_MO, 200 Mio par défaut), mesuré sur le disque toutes
// les 60 s au plus. Le filet dur de l'infra (allocation tuée au-delà de 2 × quota) n'est jamais atteint avant ce refus.
const QUOTA_MO = quotaAtelierMo();
const mesureDossier = mesureurDossier();

if (SECRET.length < 32) {
  console.error('[atelier] ATELIER_SECRET absent ou trop court : arrêt');
  process.exit(1);
}

const connexions = new Map(); // hubUserId → { proc, sortie, fin }
const toursActifs = new Set(); // AbortController des tours en cours (interrompus par /fermer)
const approbations = new Map(); // id → { hubUserId, resolve(bool) }

const journal = (o) => console.log(JSON.stringify({ tag: '[atelier]', ts: new Date().toISOString(), ...o }));

async function preparer(hubUserId) {
  const dossier = dossierClient(RACINE, hubUserId);
  await mkdir(path.join(dossier, 'config'), { recursive: true, mode: 0o700 });
  await mkdir(path.join(dossier, 'travail'), { recursive: true, mode: 0o700 });
  return dossier;
}

function lancerBinaire(dossier, args) {
  const proc = spawn(BINAIRE ?? 'binaire-introuvable', args, { cwd: path.join(dossier, 'travail'), env: environnementBinaire(dossier, { BROWSER: '/bin/false', ...reseau }), stdio: ['pipe', 'pipe', 'pipe'] });
  // Un échec de lancement ne doit jamais faire tomber le serveur (23/11 : ENOENT non rattrapé, atelier relancé).
  proc.on('error', (e) => journal({ evt: 'binaire.erreur', code: e && e.code }));
  return proc;
}

/** Fin du processus : code de sortie, ou -1 s'il n'a jamais démarré (sans quoi l'attente ne finirait pas). */
const finDe = (proc) => new Promise((r) => {
  proc.once('exit', r);
  proc.once('error', () => r(-1));
});

async function appelHub(chemin, corps) {
  const brut = JSON.stringify(corps);
  const { ts, sig } = signer(SECRET, brut);
  let r = null;
  for (const hub of adressesHub()) {
    r = await fetch(`${hub}${chemin}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Veridian-Timestamp': ts, 'X-Veridian-Atelier-Signature': sig },
      body: brut,
      // Au-delà du délai d'outil du Hub (95 s, sous les 100 s de Cloudflare) : c'est le Hub qui répond, jamais un abandon ici.
      signal: AbortSignal.timeout(100_000),
    }).catch(() => null);
    if (r) break;
  }
  if (!r) throw new Error('hub injoignable');
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`hub ${r.status} ${j.error ?? ''}`);
  return j;
}

/** Nos trois outils, relayés au Hub pour (client, tenant, session) ; le modèle ne choisit pas l'espace. */
function serveurOutils(ctx) {
  const relais = (nom) => async (args) => {
    const r = await appelHub('/api/ia/atelier/outil', { ...ctx, nom, arguments: args });
    return { content: [{ type: 'text', text: String(r.texte ?? '') }], ...(r.erreur ? { isError: true } : {}) };
  };
  return createSdkMcpServer({
    name: 'veridian',
    version: '1.0.0',
    tools: [
      tool('chercher_outils', "Trouve les outils des apps Veridian du compte pour un besoin. Rend des noms d'outils <app>.<outil>.", { besoin: z.string(), app: z.string().optional() }, relais('chercher_outils')),
      tool('decrire_outil', "Rend la description et les paramètres d'un outil trouvé par chercher_outils.", { nom: z.string() }, relais('decrire_outil')),
      tool(
        'executer_outil',
        "Exécute un outil d'une app Veridian dans l'espace de cette conversation. Lire d'abord ses paramètres avec decrire_outil.",
        { nom: z.string(), arguments: z.record(z.string(), z.unknown()).optional() },
        relais('executer_outil'),
      ),
    ],
  });
}

// ── Routes ──

async function debutConnexion(res, { hubUserId }) {
  const dossier = await preparer(hubUserId);
  connexions.get(hubUserId)?.proc.kill();
  const proc = lancerBinaire(dossier, ['auth', 'login', '--claudeai']);
  const etat = { proc, sortie: '', fin: null };
  connexions.set(hubUserId, etat);
  proc.stdout.on('data', (d) => (etat.sortie += d.toString()));
  proc.stderr.on('data', (d) => (etat.sortie += d.toString()));
  proc.on('exit', (code) => (etat.fin = code));
  proc.on('error', () => (etat.fin = -1));
  setTimeout(() => proc.kill(), 10 * 60_000).unref();
  const debut = Date.now();
  while (!adresseDeConnexion(etat.sortie) && etat.fin === null && Date.now() - debut < 15_000) await new Promise((r) => setTimeout(r, 200));
  const url = adresseDeConnexion(etat.sortie);
  journal({ evt: 'connexion.debut', ok: Boolean(url) });
  return url ? repondre(res, 200, { url }) : repondre(res, 502, { error: 'adresse_introuvable' });
}

async function codeConnexion(res, { hubUserId, code }) {
  const etat = connexions.get(hubUserId);
  if (!etat || etat.fin !== null) return repondre(res, 409, { error: 'connexion_non_commencee' });
  if (!codeValide(code)) return repondre(res, 400, { error: 'code_invalide' });
  etat.proc.stdin.write(`${code.trim()}\n`);
  const debut = Date.now();
  while (etat.fin === null && Date.now() - debut < 30_000) await new Promise((r) => setTimeout(r, 250));
  connexions.delete(hubUserId);
  journal({ evt: 'connexion.code', fin: etat.fin });
  return etat.fin === 0 ? statutConnexion(res, { hubUserId }) : repondre(res, 400, { error: 'connexion_refusee' });
}

async function statutConnexion(res, { hubUserId }) {
  const dossier = await preparer(hubUserId);
  const proc = lancerBinaire(dossier, ['auth', 'status', '--json']);
  let sortie = '';
  proc.stdout.on('data', (d) => (sortie += d.toString()));
  const code = await finDe(proc);
  let s = {};
  try {
    s = JSON.parse(sortie);
  } catch {
    s = {};
  }
  // On ne renvoie que ce qu'il faut à l'écran : connecté ou non, l'adresse, le type d'abonnement.
  const connecte = code === 0 && Boolean(s.loggedIn ?? s.authenticated ?? s.email);
  return repondre(res, 200, { connecte, email: connecte ? (s.email ?? s.account?.email ?? null) : null, abonnement: connecte ? (s.subscriptionType ?? s.plan ?? null) : null });
}

async function finConnexion(res, { hubUserId }) {
  const dossier = dossierClient(RACINE, hubUserId);
  const proc = lancerBinaire(dossier, ['auth', 'logout']);
  await finDe(proc);
  await rm(dossier, { recursive: true, force: true });
  journal({ evt: 'connexion.fin' });
  return repondre(res, 200, { deconnecte: true });
}

const tours = new Map(); // sessionId -> tour (outils-app.mjs) : un tour suspendu attend le résultat de l'app, ici et pas dans le Hub
const DUREE_ORPHELIN_MS = 2 * 60_000;

async function tour(res, { hubUserId, tenantId, sessionId, nouvelle, message, outils = [], contexte = '' }) {
  if (typeof message !== 'string' || !message.trim()) return repondre(res, 400, { error: 'message_vide' });
  if (toursEnCours >= TOURS_SIMULTANES) return repondre(res, 429, { error: 'atelier_occupe' });
  const dossier = await preparer(hubUserId);
  const utilise = await mesureDossier(RACINE);
  if (espacePlein(utilise, QUOTA_MO)) {
    // Refus propre, jamais muet : le relais le traduit (taille, limite de l'offre, quoi faire).
    journal({ evt: 'tour.espace_plein', utilise_mo: Math.round(utilise / 1048576), quota_mo: QUOTA_MO });
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    res.write(`${JSON.stringify({ type: 'erreur', code: 'espace_plein', utilise_mo: Math.round(utilise / 1048576), quota_mo: QUOTA_MO })}\n`);
    res.end(`${JSON.stringify({ type: 'fin', etat: 'espace_plein', jetons: 0 })}\n`);
    return;
  }
  // Un nouveau message remplace un tour suspendu sur des outils d'app : ses appels en attente sont refusés.
  const ancien = tours.get(sessionId);
  if (ancien?.suspendu && !ancien.fini) ancien.abandonner();
  const outilsOk = outilsValides(outils);
  const nomsApp = new Set(outilsOk.map((o) => o.nom));
  const t = creerTour({ hubUserId, sessionId });
  toursEnCours += 1;
  const arret = new AbortController();
  t.arret = arret;
  toursActifs.add(arret);
  tours.set(sessionId, t);
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
  t.attacher(res);
  res.on('close', () => t.detacher(res));
  // Une question de l'utilisateur = un tour : son identifiant suit chaque appel d'outil jusqu'aux apps (Builder, 30/11).
  const ctx = { hubUserId, tenantId, sessionId, tour: randomUUID() };
  const serveurApp = outilsOk.length
    ? createSdkMcpServer({
        name: 'app',
        version: '1.0.0',
        tools: definitionsOutils(outilsOk, t).map((d) => tool(d.nom, d.description, d.forme, d.gestionnaire)),
      })
    : null;
  const consigneApp = outilsOk.length ? "L'application de cette page expose ses propres outils (serveur app, noms mcp__app__<nom>) : pour agir sur la page, utilise-les en priorité." : '';
  const contexteTour = [consigneApp, String(contexte ?? '').slice(0, 30_000)].filter(Boolean).join('\n\n');
  const options = {
    ...optionsBinaire(dossier, serveurOutils(ctx), { sessionId, reprise: !nouvelle, appMcp: serveurApp, contexte: contexteTour }),
    env: environnementBinaire(dossier, reseau),
    ...(BINAIRE ? { pathToClaudeCodeExecutable: BINAIRE } : {}),
    includePartialMessages: true,
    abortController: arret,
    // Une écriture attend l'humain ; la lecture seule se décide au Hub, d'après la déclaration de l'outil.
    // Les outils de l'app s'exécutent chez l'utilisateur, dans son écran : autorisés sans approbation de plus.
    canUseTool: async (nom, input, options) => {
      if (estOutilApp(nom)) return { ...autoriserOutilApp(nom, nomsApp), updatedInput: input };
      if (nom !== 'mcp__veridian__executer_outil') return { behavior: 'deny', message: 'outil non autorisé' };
      // Builder (Lovable-like, Robert 30/11) : la question de l'utilisateur vaut accord pour ses écritures ; le jeton porte `initiative`
      // et `tour`, Builder ouvre son tour d'écriture (commit annulable). Les autres apps gardent l'approbation par écriture.
      if (typeof input?.nom === 'string' && input.nom.startsWith('builder.')) return { behavior: 'allow', updatedInput: input };
      const { lectureSeule } = await appelHub('/api/ia/atelier/lecture-seule', { ...ctx, nom: input.nom }).catch(() => ({ lectureSeule: false }));
      if (lectureSeule) return { behavior: 'allow', updatedInput: input };
      const id = randomUUID();
      t.ecrire({ type: 'approbation', id, outil_id: options?.toolUseID ?? null, outil: input.nom, arguments: input.arguments ?? {} });
      const ok = await new Promise((resolve) => {
        approbations.set(id, { hubUserId, resolve });
        setTimeout(() => resolve(false), ATTENTE_APPROBATION_MS).unref();
      });
      approbations.delete(id);
      return ok ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: "L'utilisateur a refusé." };
    },
  };
  try {
    // 23/11 : un tour a lu le CRM (outils sans erreur) mais seule la note d'avant les outils est arrivée. Le texte qui
    // suit le dernier outil doit arriver : en flux s'il vient, sinon celui du résultat final ; une fin anormale se dit.
    let texteApresOutil = false;
    // Le texte d'un message qui appelle un outil est une note de travail du modèle (« The CRM is Twenty; search
    // there. », 23/11), pas une réponse : chaque message est mis en attente jusqu'à sa fin, et relayé seulement s'il
    // n'a appelé aucun outil.
    let tampon = '';
    let messageAvecOutil = false;
    for await (const m of query({ prompt: message, options })) {
      const ev = m.type === 'stream_event' ? m.event : null;
      if (ev?.type === 'message_start') {
        tampon = '';
        messageAvecOutil = false;
      } else if (ev?.type === 'content_block_start' && ev.content_block?.type === 'tool_use') {
        messageAvecOutil = true;
      } else if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
        tampon += ev.delta.text;
      } else if (ev?.type === 'message_stop') {
        if (!messageAvecOutil && tampon) {
          texteApresOutil = true;
          t.ecrire({ type: 'texte', delta: tampon });
        }
        tampon = '';
      } else if (m.type === 'assistant') {
        const blocs = (m.message?.content ?? []).filter((b) => b.type === 'tool_use');
        // Les appels d'outils d'app suspendent le tour : le Hub reçoit `outil_app` puis `attente`, et rend la main à l'app.
        const enApp = blocs.filter((b) => estOutilApp(b.name) && nomsApp.has(nomDeLApp(b.name)));
        for (const b of blocs) {
          if (enApp.includes(b)) continue;
          texteApresOutil = false;
          // 30/11 : identifiant, nom réel (executer_outil porte le sien) et arguments, pour la fenêtre (ChatIa).
          t.ecrire({ type: 'outil', id: b.id, nom: b.input?.nom ?? b.name, arguments: b.input?.arguments ?? b.input ?? null });
        }
        if (enApp.length) {
          texteApresOutil = false;
          t.suspendre(enApp.map((b) => ({ id: b.id, nom: nomDeLApp(b.name), input: b.input ?? {} })));
        }
      } else if (m.type === 'user') {
        // Résultat d'un outil, tel que le SDK le rend au modèle : texte ou blocs de texte.
        for (const b of m.message?.content ?? []) {
          if (b.type === 'tool_result') {
            const texte = typeof b.content === 'string' ? b.content : (b.content ?? []).map((c) => (c?.type === 'text' ? c.text : '')).join('\n');
            t.ecrire({ type: 'outil_resultat', id: b.tool_use_id, texte: String(texte).slice(0, 4000), erreur: b.is_error === true });
          }
        }
      } else if (m.type === 'result') {
        journal({ evt: 'tour.fin', etat: m.subtype, tours: m.num_turns ?? null, texte_final: texteApresOutil });
        if (!texteApresOutil && typeof m.result === 'string' && m.result.trim()) t.ecrire({ type: 'texte', delta: `\n\n${m.result.trim()}` });
        if (m.subtype !== 'success') t.ecrire({ type: 'erreur', code: m.subtype });
        t.ecrire({ type: 'fin', etat: m.subtype, jetons: (m.usage?.input_tokens ?? 0) + (m.usage?.output_tokens ?? 0) });
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const code = /log ?in|auth|credential|401/i.test(msg) ? 'non_connecte' : 'erreur_binaire';
    journal({ evt: 'tour.erreur', code });
    t.ecrire({ type: 'erreur', code });
  } finally {
    // Ici, la requête du binaire est finie : plus rien ne viendra, le tour se clôt TOUJOURS. Un tour suspendu attend ses résultats
    // DANS la requête (le gestionnaire de l'outil), donc il n'arrive ici qu'une fois repris et fini ; son tampon part avec /tour/suite.
    // (30/11 : `if (!t.suspendu)` laissait un tour fini « suspendu » à jamais, et /tour/suite ne se fermait plus : 524 après 125 s.)
    t.terminer();
    toursEnCours -= 1;
    toursActifs.delete(arret);
    setTimeout(() => { if (tours.get(sessionId) === t && t.fini) tours.delete(sessionId); }, DUREE_ORPHELIN_MS).unref();
  }
}

/** Le Hub rend à l'atelier les résultats des outils d'app (signé, pour le tour de ce client et de cette session). */
async function resultatTour(res, { hubUserId, sessionId, resultats }) {
  const t = tours.get(sessionId);
  if (!t || t.hubUserId !== hubUserId || t.fini || !Array.isArray(resultats)) return repondre(res, 404, { error: 'tour_inconnu' });
  let recus = 0;
  for (const r of resultats) {
    if (r && typeof r.id === 'string' && t.resoudre(r.id, { texte: String(r.texte ?? '').slice(0, 20_000), erreur: r.erreur === true })) recus += 1;
  }
  return recus ? repondre(res, 200, { ok: true, recus }) : repondre(res, 409, { error: 'resultat_inconnu' });
}

/** La suite du tour, en flux : ce qui a été produit depuis la suspension (tamponné), puis le reste. */
async function suiteTour(res, { hubUserId, sessionId }) {
  const t = tours.get(sessionId);
  if (!t || t.hubUserId !== hubUserId) return repondre(res, 404, { error: 'tour_inconnu' });
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
  res.on('close', () => t.detacher(res));
  t.attacher(res);
  return undefined;
}

/**
 * Fin de l'atelier (contrat infra, 29/11) : le Hub n'a pas le droit d'arrêter un job ; il demande, signé, et l'atelier sort
 * proprement en 0 (le job paramétré passe à « dead », un nouveau clic « Connecter Claude » en fait naître un autre). Les
 * connexions en cours et les tours sont interrompus ; le volume (la connexion de l'utilisateur) reste.
 */
async function fermer(res) {
  journal({ evt: 'fermeture', connexions: connexions.size, tours: toursActifs.size });
  for (const c of connexions.values()) c.proc.kill();
  for (const t of toursActifs) t.abort();
  res.once('finish', () => {
    serveur.close();
    serveur.closeAllConnections?.();
    process.exit(0);
  });
  return repondre(res, 200, { ferme: true });
}

const ROUTES = {
  '/connexion/debut': debutConnexion,
  '/connexion/code': codeConnexion,
  '/connexion/statut': statutConnexion,
  '/connexion/fin': finConnexion,
  '/tour': tour,
  '/tour/resultat': resultatTour,
  '/tour/suite': suiteTour,
  '/fermer': fermer,
  // Une approbation ne vaut que pour le client à qui elle a été demandée.
  '/approbation': async (res, { hubUserId, id, ok }) => {
    const a = approbations.get(id);
    if (!a || a.hubUserId !== hubUserId) return repondre(res, 404, { error: 'approbation_inconnue' });
    a.resolve(ok === true);
    return repondre(res, 200, { ok: true });
  },
};

// Le gardien (regles.mjs, testé en vrai HTTP) : réseau protégé, binaire conforme, signature et anti-rejeu, tenant de
// l'atelier, intention de l'utilisateur pour /tour, fusible de capacité. Hors du réseau atelier, le pare-feu de sortie ne
// s'applique pas : fermé, et la santé échoue (relu à chaque requête : une interface peut changer).
const serveur = http.createServer(
  controleur({
    secret: SECRET,
    conformite: CONFORMITE,
    protege: () => surReseauAtelier(networkInterfaces()),
    routes: ROUTES,
    tenant: tenantDeLAtelier(),
    journal,
    // Le Hub autorise ; ici, le fusible de capacité (un client par atelier par défaut). dossierClient refuse un
    // hub_user_id mal formé avant tout.
    admis: async (corps) => {
      const dossier = dossierClient(RACINE, corps.hubUserId);
      const presents = await readdir(RACINE).catch(() => []);
      return clientAdmis(presents, path.basename(dossier), process.env.ATELIER_CLIENTS_MAX);
    },
  }),
);
serveur.listen(PORT, () => journal({ evt: 'pret', port: PORT, binaire: Boolean(BINAIRE), conforme: CONFORMITE.ok, raison: CONFORMITE.ok ? null : CONFORMITE.raison, tenant: tenantDeLAtelier() }));
