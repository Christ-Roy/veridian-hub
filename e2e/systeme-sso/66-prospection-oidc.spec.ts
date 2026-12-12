/**
 * Prospection entre par l'OIDC du Hub (VER-275, veridian-prospection docs/OIDC.md), mesuré en prod dans un vrai navigateur :
 * A. session Hub ouverte, l'adresse de Prospection tapée : arrivée sans écran, PAR `/oidc/auth` (prompt=none), jamais par le rebond ;
 * B. « Se déconnecter » dans Prospection : plus de session ni chez Prospection ni au Hub (fin de session OIDC), et pas de
 *    reconnexion silencieuse au retour ;
 * C. « Se déconnecter partout » au Hub : le cookie de Prospection, gardé à part, ne vaut plus rien (back-channel).
 * Captures : `.run/captures/66-*.png`. Épreuve : `SSO_SABOTAGE=oidc-prospection-sans-hub` ouvre A sans session Hub : il doit échouer.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import type { Browser, BrowserContext, Page } from '@playwright/test';

import { APP_URL, HUB_URL } from './lib/cibles';
import { cas } from './lib/etat';
import { compte, contexteDe } from './lib/monde';
import { creerCompteProuve } from './lib/parcours';
import { RUN_DIR } from './lib/versions';

const P = APP_URL.prospection;
const CAPTURES = join(RUN_DIR, 'captures');
const sabotage = process.env.SSO_SABOTAGE ?? '';

async function capturer(page: Page, nom: string) {
  mkdirSync(CAPTURES, { recursive: true });
  await page.screenshot({ path: join(CAPTURES, `66-${nom}.png`), fullPage: false }).catch(() => undefined);
}

const emailDe = async (page: Page, base: string, chemin: string) =>
  page.request.get(`${base}${chemin}`, { timeout: 15_000 }).then((r) => (r.ok() ? r.json() : null)).then((j) => j?.user?.email ?? null).catch(() => null);

/** Seuls les cookies du Hub : une session Prospection restée ferait passer A sans OIDC. */
async function hubSeul(browser: Browser, ctxHub: BrowserContext) {
  const etat = await ctxHub.storageState();
  const hub = new URL(HUB_URL).hostname;
  return browser.newContext({ storageState: { cookies: etat.cookies.filter((c) => c.domain.replace(/^\./, '') === hub), origins: [] } });
}

/** Entre dans Prospection par son adresse ; rend les URL complètes traversées (requêtes de document, redirections comprises). */
async function entrer(ctx: BrowserContext) {
  const page = await ctx.newPage();
  const vues: string[] = [];
  page.on('request', (r) => r.isNavigationRequest() && vues.push(r.url().split('?')[0]));
  await page.goto(`${P}/`, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => undefined);
  await page.waitForURL((u) => u.origin === new URL(P).origin && !u.pathname.startsWith('/login') && !u.pathname.startsWith('/auth/'), { timeout: 30_000 }).catch(() => undefined);
  await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
  return { page, vues };
}

cas('prospection', 'A. session Hub ouverte : Prospection ouvre sa session par /oidc/auth (prompt=none), sans écran ni rebond', async ({ browser }) => {
  const A = await compte(browser, 'A');
  const hub = await contexteDe(browser, A);
  const ctx = sabotage === 'oidc-prospection-sans-hub' ? await browser.newContext() : await hubSeul(browser, hub);
  try {
    const { page, vues } = await entrer(ctx);
    await capturer(page, 'connexion-silencieuse');
    const qui = await emailDe(page, P, '/api/auth/session');
    const parcours = vues.map((u) => new URL(u).host + new URL(u).pathname).join(' → ');
    if (!vues.some((u) => u.startsWith(`${HUB_URL}/oidc/auth`))) throw new Error(`pas passé par /oidc/auth (${parcours})`);
    if (vues.some((u) => u.includes('/api/auth/bounce/') || u.includes('/api/auth/token'))) throw new Error(`passé par l'ancien rebond (${parcours})`);
    if (new URL(page.url()).pathname.startsWith('/login')) throw new Error(`écran de connexion affiché (${parcours})`);
    if ((qui ?? '').toLowerCase() !== A.email.toLowerCase()) throw new Error(`session Prospection absente ou d'un autre compte (${qui ?? 'aucune'})`);
    return `parcours ${parcours} ; session lue chez Prospection`;
  } finally {
    await ctx.close();
    await hub.close();
  }
}, { timeout: 180_000 });

cas('prospection', 'B. « Se déconnecter » dans Prospection : plus de session ici ni au Hub, pas de reconnexion silencieuse', async ({ browser }) => {
  const A = await compte(browser, 'A');
  const hub = await contexteDe(browser, A);
  const ctx = await hubSeul(browser, hub);
  try {
    const { page } = await entrer(ctx);
    if (!(await emailDe(page, P, '/api/auth/session'))) throw new Error('pas de session Prospection au départ : rien à juger');
    await page.getByRole('button', { name: 'Mon compte' }).click();
    await page.getByRole('menuitem', { name: /Se déconnecter/ }).click();
    await page.waitForURL((u) => u.origin === new URL(P).origin && u.pathname.startsWith('/login'), { timeout: 30_000 }).catch(() => undefined);
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
    await capturer(page, 'deconnexion');
    const fin = new URL(page.url());
    const ici = await emailDe(page, P, '/api/auth/session');
    const auHub = await emailDe(page, HUB_URL, '/api/auth/session');
    if (fin.origin !== new URL(P).origin || !fin.pathname.startsWith('/login')) throw new Error(`pas revenu sur la connexion de Prospection (${fin.href})`);
    if (ici) throw new Error(`session Prospection encore ouverte (${ici})`);
    if (auHub) throw new Error(`session Hub encore ouverte (${auHub}) : la fin de session OIDC n'a pas coupé le Hub`);
    await page.goto(`${P}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
    if (!new URL(page.url()).pathname.startsWith('/login')) throw new Error(`reconnecté sans rien demander après une déconnexion (${page.url()})`);
    return `fin sur ${fin.pathname}, aucune session ni chez Prospection ni au Hub, retour sur /login sans reconnexion`;
  } finally {
    await ctx.close();
    await hub.close();
  }
}, { timeout: 180_000 });

cas('prospection', 'C. « Se déconnecter partout » au Hub : le cookie de Prospection, gardé à part, ne vaut plus rien', async ({ browser }) => {
  // Compte à part : depuis le 12/12, la déconnexion de B révoque la session de A CÔTÉ SERVEUR, et toute copie de son cookie avec.
  const A = await creerCompteProuve(browser, 'oidcc');
  const hub = await contexteDe(browser, A);
  const ctx = await hubSeul(browser, hub);
  const pHote = new URL(P).hostname;
  let garde: BrowserContext | null = null;
  try {
    const { page } = await entrer(ctx);
    if (!(await emailDe(page, P, '/api/auth/session'))) throw new Error('pas de session Prospection au départ : rien à juger');
    const etat = await ctx.storageState();
    garde = await browser.newContext({ storageState: { cookies: etat.cookies.filter((c) => c.domain.replace(/^\./, '') === pHote), origins: [] } });
    const g = await garde.newPage();
    if (!(await emailDe(g, P, '/api/auth/session'))) throw new Error('le cookie gardé à part n\'ouvre pas Prospection avant la coupure : rien à juger');
    const hp = await ctx.newPage();
    await hp.goto(`${HUB_URL}/dashboard`, { waitUntil: 'domcontentloaded' });
    const statut = await hp.evaluate(async () => (await fetch('/api/account/sessions/revoke-all', { method: 'POST' })).status);
    if (statut !== 200) throw new Error(`« se déconnecter partout » refusé par le Hub (HTTP ${statut})`);
    let apres: string | null = 'x';
    for (let i = 0; i < 12 && apres; i++) {
      await g.waitForTimeout(1_000);
      apres = await emailDe(g, P, '/api/auth/session');
    }
    await g.goto(`${P}/`, { waitUntil: 'domcontentloaded' });
    await g.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
    await capturer(g, 'deconnexion-partout');
    if (apres) throw new Error(`le cookie de Prospection vaut encore une session après « partout » (${apres})`);
    return `cookie gardé à part refusé après « se déconnecter partout » ; page finale ${new URL(g.url()).pathname}`;
  } finally {
    await garde?.close();
    await ctx.close();
    await hub.close();
  }
}, { timeout: 180_000 });

cas('prospection', 'D. ancien lien /login?next=<Prospection> (favori, mail) : arrive connecté dans Prospection, sans le rebond coupé', async ({ browser }) => {
  // Le Hub envoie une app de APPS_OIDC droit à l'adresse demandée (bounce/complete, 12/12) ; avant, il appelait son issue-magic-link
  // coupé (410) et finissait sur /auth/bounce/error. Compte à part : C a révoqué toutes les sessions de A (12/12, D arrivait déconnecté).
  const A = await creerCompteProuve(browser, 'oidcd');
  const hub = await contexteDe(browser, A);
  const ctx = await hubSeul(browser, hub);
  try {
    const page = await ctx.newPage();
    const vues: string[] = [];
    page.on('request', (r) => r.isNavigationRequest() && vues.push(r.url().split('?')[0]));
    await page.goto(`${HUB_URL}/login?next=${encodeURIComponent(`${P}/`)}`, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => undefined);
    await page.waitForURL((u) => u.origin === new URL(P).origin && !u.pathname.startsWith('/login') && !u.pathname.startsWith('/auth/'), { timeout: 45_000 }).catch(() => undefined);
    await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
    await capturer(page, 'ancien-lien');
    const parcours = vues.map((u) => new URL(u).host + new URL(u).pathname).join(' → ');
    if (vues.some((u) => u.includes('/auth/bounce/error'))) throw new Error(`page d'erreur du rebond (${parcours})`);
    if (vues.some((u) => u.startsWith(P) && u.includes('/api/auth/token'))) throw new Error(`passé par le rebond de Prospection (${parcours})`);
    if (new URL(page.url()).origin !== new URL(P).origin || new URL(page.url()).pathname.startsWith('/login')) throw new Error(`pas arrivé dans Prospection (${page.url().split('?')[0]} ; ${parcours})`);
    const qui = await emailDe(page, P, '/api/auth/session');
    if ((qui ?? '').toLowerCase() !== A.email.toLowerCase()) throw new Error(`session Prospection absente ou d'un autre compte (${qui ?? 'aucune'})`);
    return `parcours ${parcours} ; session lue chez Prospection`;
  } finally {
    await ctx.close();
    await hub.close();
  }
}, { timeout: 180_000 });
