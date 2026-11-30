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
      signal: AbortSignal.timeout(60_000),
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

async function tour(res, { hubUserId, tenantId, sessionId, nouvelle, message }) {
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
  toursEnCours += 1;
  const arret = new AbortController();
  toursActifs.add(arret);
  res.on('close', () => {
    toursEnCours -= 1;
    toursActifs.delete(arret);
  });
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
  const ecrire = (o) => res.write(`${JSON.stringify(o)}\n`);
  const ctx = { hubUserId, tenantId, sessionId };
  const options = {
    ...optionsBinaire(dossier, serveurOutils(ctx), { sessionId, reprise: !nouvelle }),
    env: environnementBinaire(dossier, reseau),
    ...(BINAIRE ? { pathToClaudeCodeExecutable: BINAIRE } : {}),
    includePartialMessages: true,
    abortController: arret,
    // Une écriture attend l'humain ; la lecture seule se décide au Hub, d'après la déclaration de l'outil.
    canUseTool: async (nom, input, options) => {
      if (nom !== 'mcp__veridian__executer_outil') return { behavior: 'deny', message: 'outil non autorisé' };
      const { lectureSeule } = await appelHub('/api/ia/atelier/lecture-seule', { ...ctx, nom: input.nom }).catch(() => ({ lectureSeule: false }));
      if (lectureSeule) return { behavior: 'allow', updatedInput: input };
      const id = randomUUID();
      ecrire({ type: 'approbation', id, outil_id: options?.toolUseID ?? null, outil: input.nom, arguments: input.arguments ?? {} });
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
          ecrire({ type: 'texte', delta: tampon });
        }
        tampon = '';
      } else if (m.type === 'assistant') {
        for (const b of m.message?.content ?? []) {
          if (b.type === 'tool_use') {
            texteApresOutil = false;
            // 30/11 : identifiant, nom réel (executer_outil porte le sien) et arguments, pour la fenêtre (ChatIa).
            ecrire({ type: 'outil', id: b.id, nom: b.input?.nom ?? b.name, arguments: b.input?.arguments ?? b.input ?? null });
          }
        }
      } else if (m.type === 'user') {
        // Résultat d'un outil, tel que le SDK le rend au modèle : texte ou blocs de texte.
        for (const b of m.message?.content ?? []) {
          if (b.type === 'tool_result') {
            const texte = typeof b.content === 'string' ? b.content : (b.content ?? []).map((c) => (c?.type === 'text' ? c.text : '')).join('\n');
            ecrire({ type: 'outil_resultat', id: b.tool_use_id, texte: String(texte).slice(0, 4000), erreur: b.is_error === true });
          }
        }
      } else if (m.type === 'result') {
        journal({ evt: 'tour.fin', etat: m.subtype, tours: m.num_turns ?? null, texte_final: texteApresOutil });
        if (!texteApresOutil && typeof m.result === 'string' && m.result.trim()) ecrire({ type: 'texte', delta: `\n\n${m.result.trim()}` });
        if (m.subtype !== 'success') ecrire({ type: 'erreur', code: m.subtype });
        ecrire({ type: 'fin', etat: m.subtype, jetons: (m.usage?.input_tokens ?? 0) + (m.usage?.output_tokens ?? 0) });
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const code = /log ?in|auth|credential|401/i.test(msg) ? 'non_connecte' : 'erreur_binaire';
    journal({ evt: 'tour.erreur', code });
    ecrire({ type: 'erreur', code });
  }
  res.end();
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
