/**
 * Connexion par le Hub seul (parente 29/11, point SSO demandé par Robert ; règle du 06/11 : le rebond HMAC pour les humains, le Hub seule source).
 * Deux promesses, mesurées sur ce qui est servi, app par app :
 *
 * A. Rebond silencieux. Session Hub ouverte, l'adresse de l'app tapée DIRECTEMENT (jamais la tuile du Hub, que le cas 04 mesure déjà) : arrivée
 *    dans l'app, sans son écran de connexion. Contrat : CONTRAT-HUB §6bis.8.0, « Ce que chaque app doit faire », point 1 (redirection vers
 *    `<hub>/api/auth/bounce/prepare?next=<url demandée>&auto=1`). Mail, Analytics, Academy ; Prospection en témoin (déjà conforme, doit passer).
 *    Captures : `.run/captures/61-<app>.png`.
 * B. Connexion locale fermée. Un compte relié au Hub n'OUVRE aucune connexion locale (code par mail, lien magique, mot de passe) : l'app répond
 *    `403 {"error":"connexion_par_le_hub"}` avant de lire le moindre secret. Couvre a fortiori l'organisation à connexion obligatoire (§5.19.6) :
 *    sans porte locale, la seule entrée est le rebond, et c'est le Hub qui lit l'obligation. Mail et Analytics.
 *
 * Attendu ROUGE au 29/11 (mesuré) : Mail, Analytics et Academy réaffichent leur connexion ; Mail (`user.signin`) et Analytics (mot de passe, code,
 * lien) ouvrent une connexion locale. Chaque app passe au vert en appliquant le contrat ; elle se déclare corrigée dans `lib/cibles.ts`.
 * Épreuve : `SSO_SABOTAGE=hub-seul-sans-session` ouvre le témoin SANS session Hub : il doit échouer (la mesure distingue arrivé et pas arrivé).
 */
import { createHmac, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import type { Browser, BrowserContext, Page } from '@playwright/test';

import { APP_URL, HUB_URL, type AppKey } from './lib/cibles';
import { cas, NonAbouti } from './lib/etat';
import { adminOk, secretDe } from './lib/hub-admin';
import { assurerRybbit, compte, contexteDe } from './lib/monde';
import { ouvrirApp } from './lib/parcours';
import { RUN_DIR } from './lib/versions';

const CAPTURES = join(RUN_DIR, 'captures');
const ACADEMY = process.env.ACADEMY_URL || 'https://academy.app.veridian.site';
const sabotage = process.env.SSO_SABOTAGE ?? '';

/**
 * Preuve POSITIVE de session, lue chez l'app elle-même : l'absence de formulaire ne suffit pas (29/11, premier passage : Analytics « passait »
 * sans compte Analytics, sur sa page d'accueil anonyme). Rend l'adresse vue par l'app, ou null.
 */
type Preuve = (page: Page) => Promise<string | null>;
const lireJson = async (page: Page, url: string) => page.request.get(url, { timeout: 15_000 }).then((r) => (r.ok() ? r.json() : null)).catch(() => null);
/** `espace` : l'app finit sur le sous-domaine de l'espace (CRM), pas sur l'hôte tapé. */
type Entree = { app: AppKey | null; nom: string; url: string; connexion: RegExp; session: Preuve; espace?: boolean };
const CRM_RACINE = new URL(APP_URL.twenty).hostname;
/** Où l'on entre (une page protégée de l'app), à quoi se reconnaît son écran de connexion, et comment elle dit qui est connecté. */
const ENTREES: Entree[] = [
  { app: 'prospection', nom: 'prospection', url: `${APP_URL.prospection}/`, connexion: /^\/login/,
    session: async (p) => (await lireJson(p, `${APP_URL.prospection}/api/auth/session`))?.user?.email ?? null },
  { app: 'notifuse', nom: 'mail', url: `${APP_URL.notifuse}/console/`, connexion: /^\/console\/signin/,
    // La console garde son jeton en localStorage (pas de cookie) : on lit `user.me` avec lui.
    session: async (p) => {
      const jeton = await p.evaluate(() => Object.entries(localStorage).find(([k]) => /token/i.test(k))?.[1] ?? null).catch(() => null);
      if (!jeton) return null;
      const r = await p.request.get(`${APP_URL.notifuse}/api/user.me`, { headers: { authorization: `Bearer ${String(jeton).replace(/^"|"$/g, '')}` } }).catch(() => null);
      return r?.ok() ? ((await r.json().catch(() => null))?.user?.email ?? null) : null;
    } },
  { app: 'analytics', nom: 'analytics', url: `${APP_URL.analytics}/`, connexion: /^\/(login|signup)/,
    session: async (p) => (await lireJson(p, `${APP_URL.analytics}/api/auth/get-session`))?.user?.email ?? null },
  // Academy n'a pas de route de session : son serveur renvoie un anonyme de /bienvenue sur /auth/depart (307, mesuré le 29/11). Un 200 sans
  // redirection, avec les cookies de la page, est donc sa preuve de session.
  { app: null, nom: 'academy', url: `${ACADEMY}/`, connexion: /^\/(login|auth\/depart)/,
    session: async (p) => {
      const r = await p.request.get(`${ACADEMY}/bienvenue`, { maxRedirects: 0, timeout: 15_000 }).catch(() => null);
      return r?.status() === 200 ? 'session reconnue par Academy' : null;
    } },
  // Le CRM (12/12, OIDC servi en 2.56.1-veridian-d9503c4) finit sur l'hôte de l'espace : la session s'y lit par `currentUser`.
  { app: 'twenty', nom: 'crm', url: `${APP_URL.twenty}/`, connexion: /^\/(welcome|auth\/hub\/|sign-in|verify)/, espace: true,
    session: async (p) =>
      p
        .evaluate(async () => {
          const r = await fetch('/metadata', {
            method: 'POST',
            credentials: 'include',
            headers: { 'content-type': 'application/json', 'x-twenty-session-cookie': '1' },
            body: JSON.stringify({ query: '{currentUser{email}}' }),
          });
          return ((await r.json().catch(() => null)) as { data?: { currentUser?: { email?: string } } } | null)?.data?.currentUser?.email ?? null;
        })
        .catch(() => null) },
];
/** L'hôte d'arrivée attendu : celui tapé, ou (CRM) un sous-domaine d'espace sous la racine du CRM. */
const arriveDans = (e: Entree, hote: string) =>
  e.espace ? hote !== CRM_RACINE && hote.endsWith(`.${CRM_RACINE}`) : hote === new URL(e.url).host;

/**
 * La page de connexion elle-même, tapée directement : elle doit rebondir aussi (§6bis.8.0.1 point 1). C'est là que le constat du 29/11 (session
 * ODH) a vu l'écran de connexion réaffiché, alors qu'une page protégée rebondit déjà.
 */
for (const e of [...ENTREES]) {
  const page = { prospection: '/login', mail: '/console/signin', analytics: '/login', academy: '/login', crm: '/welcome' }[e.nom];
  if (page) ENTREES.push({ ...e, nom: `${e.nom}-connexion`, url: new URL(page, e.url).toString() });
}

/** Seuls les cookies du Hub : une session d'app restée d'un cas précédent ferait passer le cas sans rebond. */
async function contexteHubSeul(browser: Browser, ctxHub: BrowserContext) {
  const etat = await ctxHub.storageState();
  const hub = new URL(HUB_URL).hostname;
  return browser.newContext({ storageState: { cookies: etat.cookies.filter((c) => c.domain.replace(/^\./, '') === hub), origins: [] } });
}

async function entrerParLApp(ctx: BrowserContext, e: Entree) {
  const page = await ctx.newPage();
  const hote = new URL(e.url).host;
  const navigations: string[] = [];
  page.on('framenavigated', (f) => {
    if (f === page.mainFrame()) navigations.push(new URL(f.url()).host + new URL(f.url()).pathname);
  });
  await page.goto(e.url, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => {});
  await page.waitForURL((u) => arriveDans(e, u.host) && !e.connexion.test(u.pathname), { timeout: 45_000 }).catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => {});
  await page.waitForTimeout(2_000);
  const fin = new URL(page.url());
  if (/chromewebdata|^chrome-error:/.test(page.url())) {
    await page.close();
    throw new NonAbouti(`${e.nom} : navigation en erreur réseau, aucune réponse à juger`);
  }
  // L'écran de connexion d'une SPA n'existe que dans le navigateur : on compte les champs VISIBLES.
  const champs = await page.locator('input[type=email]:visible, input[type=password]:visible, input[name=email]:visible').count().catch(() => 0);
  const qui = await e.session(page);
  mkdirSync(CAPTURES, { recursive: true });
  await page.screenshot({ path: join(CAPTURES, `61-${e.nom}.png`), fullPage: false }).catch(() => undefined);
  await page.close();
  return { hote: fin.host, chemin: fin.pathname, champs, qui, attendu: hote, navigations };
}

function jugerArrivee(e: Entree, r: Awaited<ReturnType<typeof entrerParLApp>>, email: string) {
  const vu = `fin sur ${r.hote}${r.chemin}, ${r.champs} champ(s) de connexion visible(s), parcours ${r.navigations.slice(0, 6).join(' → ')}`;
  if (!arriveDans(e, r.hote)) throw new Error(`${e.nom} : pas arrivé dans l'app (${vu})`);
  if (e.connexion.test(r.chemin) || r.champs > 0) throw new Error(`${e.nom} : écran de connexion de l'app réaffiché malgré la session Hub (${vu})`);
  if (!r.qui) throw new Error(`${e.nom} : aucune session ouverte dans l'app, selon l'app elle-même (${vu})`);
  if (r.qui.includes('@') && r.qui.toLowerCase() !== email.toLowerCase()) throw new Error(`${e.nom} : l'app a ouvert la session d'un AUTRE compte (${vu})`);
  return `${vu} ; session lue chez l'app`;
}

/** Le compte A, relié à chaque app mesurée (Academy est réservée : on ouvre son accès, `delete-tenant` retire l'espace au nettoyage). */
async function compteRelie(browser: Browser) {
  const A = await compte(browser, 'A');
  assurerRybbit(A);
  await adminOk('POST', 'tenants/app-access', { user_email: A.email, app: 'academy', enabled: true });
  return A;
}

// ── A. Rebond silencieux ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
for (const e of ENTREES) {
  cas(e.app, `${e.nom} : session Hub ouverte, l'adresse de l'app tapée directement arrive sans son écran de connexion`, async ({ browser }) => {
    const A = await compteRelie(browser);
    const sansSession = sabotage === 'hub-seul-sans-session' && e.nom === 'prospection';
    const hub = await contexteDe(browser, A);
    // Le CRM n'a d'espace qu'une fois ouvert depuis le Hub (première ouverture) : sans lui, rien à quoi arriver.
    if (e.app === 'twenty') await ouvrirApp(hub, 'twenty');
    const ctx = sansSession ? await browser.newContext() : await contexteHubSeul(browser, hub);
    try {
      return jugerArrivee(e, await entrerParLApp(ctx, e), A.email);
    } finally {
      await ctx.close();
      await hub.close();
    }
  }, { timeout: 180_000 });
}

// ── B. Connexion locale fermée ──────────────────────────────────────────────────────────────────────────────────────────────────────────
type Porte = { app: AppKey; nom: string; chemin: string; corps: (email: string) => Record<string, unknown> };
const PORTES: Porte[] = [
  { app: 'notifuse', nom: 'Mail, code par mail', chemin: '/api/user.signin', corps: (email) => ({ email }) },
  { app: 'analytics', nom: 'Analytics, mot de passe', chemin: '/api/auth/sign-in/email', corps: (email) => ({ email, password: `faux-${Date.now()}-Aa1!` }) },
  { app: 'analytics', nom: 'Analytics, code par mail', chemin: '/api/auth/email-otp/send-verification-otp', corps: (email) => ({ email, type: 'sign-in' }) },
  { app: 'analytics', nom: 'Analytics, lien magique', chemin: '/api/auth/sign-in/magic-link', corps: (email) => ({ email, callbackURL: '/' }) },
];

for (const p of PORTES) {
  cas(p.app, `${p.nom} : un compte relié au Hub n'ouvre pas de connexion locale (403 connexion_par_le_hub)`, async ({ browser }) => {
    const A = await compteRelie(browser);
    const base = APP_URL[p.app];
    const r = await fetch(`${base}${p.chemin}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: new URL(base).origin },
      body: JSON.stringify(p.corps(A.email)),
      redirect: 'manual',
    });
    const texte = (await r.text().catch(() => '')).slice(0, 300);
    if (r.status >= 500) throw new NonAbouti(`${p.nom} : HTTP ${r.status}, l'app ne répond pas, rien à juger`);
    const ferme = r.status === 403 && /connexion_par_le_hub/.test(texte);
    if (!ferme) throw new Error(`${p.nom} : la connexion locale reste ouverte pour un compte relié au Hub (HTTP ${r.status} ${texte.replace(/\s+/g, ' ').slice(0, 140)})`);
    return `HTTP 403 connexion_par_le_hub`;
  }, { timeout: 120_000 });
}

// ── B bis. La règle tient au Hub, et l'app la suit (parente 29/11) ─────────────────────────────────────────────────────────────────────
// Adresse prouvée → fermée ; non prouvée hors organisation obligatoire → OUVERTE (relié sans preuve, le client serait enfermé dehors).
// L'organisation obligatoire (non prouvé mais membre → fermée) est tenue par __tests__/lib/apps/porte-locale.test.ts.

/** Appel signé comme le fait une app (`ts.nonce.corps`, secret de l'app, nonce unique) : ce qu'Analytics demandera avant chaque connexion locale. */
async function demanderPorte(email: string) {
  const corps = JSON.stringify({ email });
  const ts = String(Date.now());
  const nonce = randomBytes(18).toString('base64url');
  // vers-le-hub : le Hub vérifie lui-même la signature de l'app (verifierAppel : HMAC du secret d'Analytics sur ts.nonce.corps, nonce unique).
  const sig = createHmac('sha256', secretDe('ANALYTICS_HUB_API_SECRET')).update(`${ts}.${nonce}.${corps}`).digest('hex');
  const r = await fetch(`${HUB_URL}/api/apps/porte-locale`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-veridian-app': 'analytics', 'x-veridian-timestamp': ts, 'x-veridian-nonce': nonce, 'x-veridian-hub-signature': sig },
    body: corps,
  });
  return { statut: r.status, corps: await r.json().catch(() => null) };
}

cas(null, 'le Hub dit la porte locale : adresse prouvée fermée, non prouvée hors organisation obligatoire ouverte', async ({ browser }) => {
  const A = await compte(browser, 'A');
  const NP = await compte(browser, 'NP');
  const a = await demanderPorte(A.email);
  const np = await demanderPorte(NP.email);
  const vu = `prouvée → HTTP ${a.statut} ${JSON.stringify(a.corps)} ; non prouvée → HTTP ${np.statut} ${JSON.stringify(np.corps)}`;
  if (a.statut === 404 || np.statut === 404) throw new Error(`route du Hub absente (${vu})`);
  if (!(a.statut === 200 && a.corps?.fermee === true && a.corps?.raison === 'adresse_prouvee')) throw new Error(`adresse prouvée non fermée (${vu})`);
  if (!(np.statut === 200 && np.corps?.fermee === false && np.corps?.raison === 'adresse_non_prouvee')) throw new Error(`adresse non prouvée fermée à tort (${vu})`);
  return vu;
}, { timeout: 120_000 });

for (const p of PORTES.filter((x) => x.nom !== 'Analytics, mot de passe')) {
  cas(p.app, `${p.nom} : un compte NON prouvé hors organisation obligatoire garde sa porte locale`, async ({ browser }) => {
    const NP = await compte(browser, 'NP');
    const base = APP_URL[p.app];
    const r = await fetch(`${base}${p.chemin}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: new URL(base).origin },
      body: JSON.stringify(p.corps(NP.email)),
      redirect: 'manual',
    });
    const texte = (await r.text().catch(() => '')).slice(0, 300);
    if (r.status >= 500) throw new NonAbouti(`${p.nom} : HTTP ${r.status}, l'app ne répond pas, rien à juger`);
    if (r.status === 403 && /connexion_par_le_hub/.test(texte)) throw new Error(`${p.nom} : porte locale fermée à un compte non prouvé, qui serait enfermé dehors`);
    return `porte locale laissée ouverte (HTTP ${r.status})`;
  }, { timeout: 120_000 });
}
