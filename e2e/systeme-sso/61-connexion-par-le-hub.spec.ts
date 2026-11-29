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
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import type { Browser, BrowserContext } from '@playwright/test';

import { APP_URL, type AppKey } from './lib/cibles';
import { cas, NonAbouti } from './lib/etat';
import { adminOk } from './lib/hub-admin';
import { assurerRybbit, compte, contexteDe } from './lib/monde';
import { RUN_DIR } from './lib/versions';

const CAPTURES = join(RUN_DIR, 'captures');
const ACADEMY = process.env.ACADEMY_URL || 'https://academy.app.veridian.site';
const sabotage = process.env.SSO_SABOTAGE ?? '';

type Entree = { app: AppKey | null; nom: string; url: string; connexion: RegExp };
/** Où l'on entre (une page protégée de l'app) et à quoi se reconnaît son écran de connexion. */
const ENTREES: Entree[] = [
  { app: 'prospection', nom: 'prospection', url: `${APP_URL.prospection}/`, connexion: /^\/login/ },
  { app: 'notifuse', nom: 'mail', url: `${APP_URL.notifuse}/console/`, connexion: /^\/console\/signin/ },
  { app: 'analytics', nom: 'analytics', url: `${APP_URL.analytics}/`, connexion: /^\/(login|signup)/ },
  { app: null, nom: 'academy', url: `${ACADEMY}/`, connexion: /^\/login/ },
];

async function entrerParLApp(ctx: BrowserContext, e: Entree) {
  const page = await ctx.newPage();
  const hote = new URL(e.url).host;
  const navigations: string[] = [];
  page.on('framenavigated', (f) => {
    if (f === page.mainFrame()) navigations.push(new URL(f.url()).host + new URL(f.url()).pathname);
  });
  await page.goto(e.url, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => {});
  await page.waitForURL((u) => u.host === hote && !e.connexion.test(u.pathname), { timeout: 30_000 }).catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => {});
  await page.waitForTimeout(2_000);
  const fin = new URL(page.url());
  if (/chromewebdata|^chrome-error:/.test(page.url())) {
    await page.close();
    throw new NonAbouti(`${e.nom} : navigation en erreur réseau, aucune réponse à juger`);
  }
  // L'écran de connexion d'une SPA n'existe que dans le navigateur : on compte les champs VISIBLES.
  const champs = await page.locator('input[type=email]:visible, input[type=password]:visible, input[name=email]:visible').count().catch(() => 0);
  mkdirSync(CAPTURES, { recursive: true });
  await page.screenshot({ path: join(CAPTURES, `61-${e.nom}.png`), fullPage: false }).catch(() => undefined);
  await page.close();
  return { hote: fin.host, chemin: fin.pathname, champs, attendu: hote, navigations };
}

function jugerArrivee(e: Entree, r: Awaited<ReturnType<typeof entrerParLApp>>) {
  const vu = `fin sur ${r.hote}${r.chemin}, ${r.champs} champ(s) de connexion visible(s), parcours ${r.navigations.slice(0, 6).join(' → ')}`;
  if (r.hote !== r.attendu) throw new Error(`${e.nom} : pas arrivé dans l'app (${vu})`);
  if (e.connexion.test(r.chemin) || r.champs > 0) throw new Error(`${e.nom} : écran de connexion de l'app réaffiché malgré la session Hub (${vu})`);
  return vu;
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
    const ctx = sansSession ? await browser.newContext() : await contexteDe(browser, A);
    try {
      return jugerArrivee(e, await entrerParLApp(ctx, e));
    } finally {
      await ctx.close();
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
