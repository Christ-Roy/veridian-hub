/**
 * Un cookie du Hub copié dans un autre navigateur ne survit pas à la déconnexion (12/12, faille mesurée en prod par Analytics).
 * Avant : « Se déconnecter » effaçait le cookie du navigateur A seulement ; le navigateur B, qui en gardait une copie, restait
 * connecté au Hub et y rentrait en silence. Désormais la session est révoquée CÔTÉ SERVEUR (`sessions_revoquees`, lu par le
 * callback `jwt`), et toutes les copies de son cookie tombent.
 * A. « Se déconnecter » au Hub (Auth.js) dans A : B, avec la copie, n'a plus de session et retombe sur la connexion.
 * B. A ouvre Prospection (session OIDC du fournisseur), puis « Se déconnecter des applications Veridian » (`/oidc/session/end`) :
 *    même verdict pour B.
 * Témoin : avant la déconnexion, B est bien connecté avec sa copie (sinon le cas ne mesure rien).
 * Captures : `.run/captures/71-*.png`. Vu rouge sur la prod d'avant le correctif (B gardait la session), vert après.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import type { Browser, BrowserContext, Page } from '@playwright/test';

import { APP_URL, HUB_URL } from './lib/cibles';
import { cas, NonAbouti } from './lib/etat';
import { contexteDe } from './lib/monde';
import { creerCompteProuve } from './lib/parcours';
import { RUN_DIR } from './lib/versions';

const CAPTURES = join(RUN_DIR, 'captures');
const capturer = async (page: Page, nom: string) => {
  mkdirSync(CAPTURES, { recursive: true });
  await page.screenshot({ path: join(CAPTURES, `71-${nom}.png`), fullPage: false }).catch(() => undefined);
};

/** La session du Hub vue par ce navigateur : l'adresse du compte, ou null. */
const qui = async (ctx: BrowserContext): Promise<string | null> =>
  ctx.request.get(`${HUB_URL}/api/auth/session`, { timeout: 15_000 }).then((r) => (r.ok() ? r.json() : null)).then((j) => j?.user?.email ?? null).catch(() => null);

/** Le navigateur B : une copie conforme des cookies du Hub de A, rien d'autre. */
async function copie(browser: Browser, a: BrowserContext): Promise<BrowserContext> {
  const hub = new URL(HUB_URL).hostname;
  const cookies = (await a.storageState()).cookies.filter((c) => c.domain.replace(/^\./, '') === hub || hub.endsWith(c.domain.replace(/^\./, '')));
  return browser.newContext({ storageState: { cookies, origins: [] } });
}

async function verdictB(b: BrowserContext, email: string, nom: string): Promise<string> {
  const vue = await qui(b);
  const page = await b.newPage();
  await page.goto(`${HUB_URL}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => undefined);
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
  await capturer(page, nom);
  const chemin = new URL(page.url()).pathname;
  if (vue?.toLowerCase() === email.toLowerCase()) throw new Error(`le cookie copié garde la session de ${email} après la déconnexion (B sur ${chemin})`);
  if (chemin.startsWith('/dashboard')) throw new Error(`B entre encore dans le tableau de bord (${page.url().split('?')[0]})`);
  return `B sans session, renvoyé sur ${chemin}`;
}

cas(null, 'cookie copié · A : « Se déconnecter » au Hub coupe aussi la copie gardée dans un autre navigateur', async ({ browser }) => {
  const C = await creerCompteProuve(browser, 'copiea');
  const a = await contexteDe(browser, C);
  const b = await copie(browser, a);
  try {
    if ((await qui(b))?.toLowerCase() !== C.email.toLowerCase()) throw new NonAbouti('témoin : la copie du cookie ne donne pas la session avant la déconnexion');
    // Déconnexion Auth.js telle que le bouton du Hub la fait : jeton CSRF, puis POST /api/auth/signout.
    const csrf = ((await (await a.request.get(`${HUB_URL}/api/auth/csrf`)).json()) as { csrfToken?: string }).csrfToken;
    if (!csrf) throw new NonAbouti('jeton CSRF illisible');
    await a.request.post(`${HUB_URL}/api/auth/signout`, { form: { csrfToken: csrf, callbackUrl: `${HUB_URL}/login` }, maxRedirects: 0 });
    if (await qui(a)) throw new Error('A est encore connecté après sa propre déconnexion');
    return await verdictB(b, C.email, 'hub-copie');
  } finally {
    await b.close().catch(() => {});
    await a.close().catch(() => {});
  }
}, { timeout: 300_000 });

cas(null, 'cookie copié · B : « Se déconnecter des applications Veridian » (fin de session OIDC) coupe aussi la copie', async ({ browser }) => {
  const C = await creerCompteProuve(browser, 'copieb');
  const a = await contexteDe(browser, C);
  const b = await copie(browser, a);
  try {
    if ((await qui(b))?.toLowerCase() !== C.email.toLowerCase()) throw new NonAbouti('témoin : la copie du cookie ne donne pas la session avant la déconnexion');
    // Le scénario d'Analytics : A est connecté à une app par OIDC (session du fournisseur ouverte), puis se déconnecte des apps.
    const page = await a.newPage();
    await page.goto(`${APP_URL.prospection.replace(/\/+$/, '')}/`, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => undefined);
    await page.waitForURL((u) => u.origin === new URL(APP_URL.prospection).origin && !u.pathname.startsWith('/auth/') && !u.pathname.startsWith('/api/'), { timeout: 45_000 }).catch(() => undefined);
    await page.goto(`${HUB_URL}/oidc/session/end`, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await capturer(page, 'oidc-confirmation');
    const bouton = page.locator('button[form="op.logoutForm"]');
    if (!(await bouton.count())) throw new NonAbouti('pas de session OIDC ouverte dans A : rien à déconnecter côté fournisseur');
    await bouton.click();
    await page.waitForLoadState('domcontentloaded');
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
    if (await qui(a)) throw new Error('A est encore connecté au Hub après « Se déconnecter des applications Veridian »');
    return await verdictB(b, C.email, 'oidc-copie');
  } finally {
    await b.close().catch(() => {});
    await a.close().catch(() => {});
  }
}, { timeout: 300_000 });
