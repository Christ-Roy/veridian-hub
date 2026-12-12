/**
 * Membre de deux organisations chez Prospection (VER-252), en prod, sur ce qui est servi. Prospection lit `veridian_orgs` dans l'id_token,
 * le croise avec ses espaces (`tenants.hub_tenant_id`) : une organisation, on entre ; plusieurs sans choix mémorisé, l'écran `/espaces`
 * (boutons `[data-veridian-organisation="<id local>"]`, POST /api/espaces, cookie `veridian-espace` d'un an) ; un choix valable, on entre.
 * Compte C jetable : propriétaire de son organisation et membre d'une deuxième, toutes deux reliées à Prospection.
 * A. session Hub seule, `prospection/` tapé : /oidc/auth puis /espaces, qui montre les deux ;
 * B. clic sur la deuxième : retour sur `/`, GET /api/espaces dit `courant` = la deuxième ;
 * C. nouveau contexte, cookies du Hub ET `veridian-espace` : arrivée directe sur `/`, sans /espaces, `courant` = la deuxième ;
 * D. un compte d'une seule organisation n'arrive jamais sur /espaces.
 * Captures : `.run/captures/70-choix.png`, `70-apres-choix.png`. Épreuve : `SSO_SABOTAGE=deux-orgs-sans-membre` n'ajoute pas C à la
 * deuxième organisation : A doit échouer (une seule organisation, pas d'écran).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import type { Browser, BrowserContext, Page } from '@playwright/test';

import { APP_URL, HUB_URL } from './lib/cibles';
import { cas, NonAbouti } from './lib/etat';
import { admin, adminOk, lookup, marquerTest } from './lib/hub-admin';
import { contexteDe } from './lib/monde';
import { creerCompteProuve, type Compte } from './lib/parcours';
import { RUN_DIR } from './lib/versions';

const P = APP_URL.prospection.replace(/\/+$/, '');
const CAPTURES = join(RUN_DIR, 'captures');
const sabotage = process.env.SSO_SABOTAGE ?? '';
type Espaces = { courant: string | { id: string } | null; espaces: { id: string; nom: string; hubTenantId: string | null }[] };

const capturer = async (page: Page, nom: string) => {
  mkdirSync(CAPTURES, { recursive: true });
  await page.screenshot({ path: join(CAPTURES, `70-${nom}.png`), fullPage: false }).catch(() => undefined);
};
const idCourant = (e: Espaces | null) => (e?.courant && typeof e.courant === 'object' ? e.courant.id : e?.courant) ?? null;
const lireEspaces = async (page: Page): Promise<Espaces | null> =>
  page.request.get(`${P}/api/espaces`, { timeout: 15_000 }).then((r) => (r.ok() ? r.json() : null)).catch(() => null);

/** Seuls les cookies du Hub (et, si demandé, le choix d'espace de Prospection) : aucune session Prospection restée. */
async function contexteHub(browser: Browser, ctxHub: BrowserContext, garderChoix?: BrowserContext) {
  const hub = new URL(HUB_URL).hostname;
  const cookies = (await ctxHub.storageState()).cookies.filter((c) => c.domain.replace(/^\./, '') === hub);
  const choix = garderChoix ? (await garderChoix.storageState()).cookies.filter((c) => c.name === 'veridian-espace') : [];
  return browser.newContext({ storageState: { cookies: [...cookies, ...choix], origins: [] } });
}

async function entrer(ctx: BrowserContext) {
  const page = await ctx.newPage();
  const vues: string[] = [];
  page.on('request', (r) => r.isNavigationRequest() && vues.push(r.url().split('?')[0]));
  await page.goto(`${P}/`, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => undefined);
  await page.waitForURL((u) => u.origin === new URL(P).origin && !u.pathname.startsWith('/auth/') && !u.pathname.startsWith('/api/'), { timeout: 45_000 }).catch(() => undefined);
  await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
  const parcours = vues.map((u) => new URL(u).host + new URL(u).pathname).join(' → ');
  return { page, vues, parcours };
}

/** Une organisation Hub reliée à Prospection (ouverte par le chemin du Hub). */
async function ouvrirProspection(c: Compte): Promise<string> {
  const t = (await lookup(c.email)).json?.tenants?.[0] as { id: string } | undefined;
  if (!t) throw new NonAbouti(`${c.email} sans organisation`);
  const o = await adminOk<{ apps: { app: string; etat: string }[] }>('POST', `tenants/${t.id}/ouvrir`, { apps: ['prospection'] });
  if (o.apps.find((a) => a.app === 'prospection')?.etat !== 'ouverte') throw new NonAbouti(`Prospection non ouverte pour ${t.id} : ${JSON.stringify(o.apps)}`);
  return t.id;
}

let monde: Promise<{ C: Compte; T2: string }> | null = null;
function deuxOrganisations(browser: Browser) {
  monde ??= (async () => {
    const C = await creerCompteProuve(browser, 'orgs2c');
    const O = await creerCompteProuve(browser, 'orgs2o');
    await ouvrirProspection(C);
    const T2 = await ouvrirProspection(O);
    // Un MEMBRE n'a son organisation dans `veridian_orgs` que si le rôle porté y est ouvert (ROLE_PORTE, fermé sans Robert, VER-245) :
    // la batterie ouvre ses organisations d'épreuve pour 24 h (`marquerTest`), jamais celles d'un client.
    await marquerTest(T2);
    // Les membres partent chez les apps par le document d'organisation (lib/organisations/emission.ts), et seulement vers les modules
    // cochés d'une organisation RÉGLÉE au Hub : ouvrir l'app ne suffit pas (12/12, rien n'arrivait chez Prospection).
    const reglage = await admin('PUT', `organisations/${T2}`, { modules: ['prospection'] });
    if (reglage.status !== 200) throw new NonAbouti(`réglage de l'organisation ${T2} : HTTP ${reglage.status} ${JSON.stringify(reglage.json).slice(0, 160)}`);
    if (sabotage !== 'deux-orgs-sans-membre') {
      const r = await admin('POST', `tenants/${T2}/members`, { email: C.email, role: 'member' });
      if (r.status !== 200 && r.status !== 201 && r.status !== 207) throw new NonAbouti(`membre de la deuxième organisation : HTTP ${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
    }
    return { C, T2 };
  })();
  return monde;
}

let choixFait: BrowserContext | null = null;
let espaceDeux: string | null = null;

cas('prospection', 'deux organisations · A et B : écran /espaces avec les deux, le choix de la deuxième est retenu', async ({ browser }) => {
  const { C, T2 } = await deuxOrganisations(browser);
  const hub = await contexteDe(browser, C);
  const ctx = await contexteHub(browser, hub);
  const { page, vues, parcours } = await entrer(ctx);
  if (!vues.some((u) => u.startsWith(`${HUB_URL}/oidc/auth`))) throw new Error(`pas passé par /oidc/auth (${parcours})`);
  if (!new URL(page.url()).pathname.startsWith('/espaces')) throw new Error(`pas d'écran /espaces (fin sur ${page.url().split('?')[0]} ; ${parcours})`);
  const boutons = page.locator('[data-veridian-organisation]');
  const n = await boutons.count();
  await capturer(page, 'choix');
  if (n < 2) throw new Error(`l'écran montre ${n} organisation(s), attendu 2`);
  const avant = await lireEspaces(page);
  const deux = avant?.espaces.find((e) => e.hubTenantId === T2);
  if (!deux) throw new Error(`l'espace relié à la deuxième organisation n'est pas listé par /api/espaces : ${JSON.stringify(avant).slice(0, 200)}`);
  await page.locator(`[data-veridian-organisation="${deux.id}"]`).click();
  await page.waitForURL((u) => u.origin === new URL(P).origin && !u.pathname.startsWith('/espaces'), { timeout: 30_000 }).catch(() => undefined);
  await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
  await capturer(page, 'apres-choix');
  const apres = await lireEspaces(page);
  if (new URL(page.url()).pathname !== '/') throw new Error(`après le choix, fin sur ${page.url().split('?')[0]}`);
  if (idCourant(apres) !== deux.id) throw new Error(`courant = ${idCourant(apres)}, attendu ${deux.id}`);
  choixFait = ctx;
  espaceDeux = deux.id;
  await hub.close();
  return `${n} organisations à l'écran ; choix de la deuxième retenu (${parcours})`;
}, { timeout: 600_000 });

cas('prospection', 'deux organisations · C : choix mémorisé (cookie veridian-espace), arrivée directe sans /espaces', async ({ browser }) => {
  if (!choixFait || !espaceDeux) throw new NonAbouti('le choix de A et B n\'a pas eu lieu');
  const { C } = await deuxOrganisations(browser);
  const hub = await contexteDe(browser, C);
  const ctx = await contexteHub(browser, hub, choixFait);
  try {
    const { page, vues, parcours } = await entrer(ctx);
    if (vues.some((u) => new URL(u).pathname.startsWith('/espaces'))) throw new Error(`repassé par /espaces malgré le choix mémorisé (${parcours})`);
    if (new URL(page.url()).pathname !== '/') throw new Error(`fin sur ${page.url().split('?')[0]} (${parcours})`);
    const e = await lireEspaces(page);
    if (idCourant(e) !== espaceDeux) throw new Error(`courant = ${idCourant(e)}, attendu ${espaceDeux}`);
    return `arrivée directe, courant = la deuxième (${parcours})`;
  } finally {
    await ctx.close();
    await hub.close();
    await choixFait?.close().catch(() => undefined);
  }
}, { timeout: 300_000 });

cas('prospection', 'une seule organisation · D : jamais l\'écran /espaces', async ({ browser }) => {
  const U = await creerCompteProuve(browser, 'orgs1');
  await ouvrirProspection(U);
  const hub = await contexteDe(browser, U);
  const ctx = await contexteHub(browser, hub);
  try {
    const { page, vues, parcours } = await entrer(ctx);
    if (vues.some((u) => new URL(u).pathname.startsWith('/espaces'))) throw new Error(`écran /espaces pour une seule organisation (${parcours})`);
    if (new URL(page.url()).pathname.startsWith('/login')) throw new Error(`écran de connexion (${parcours})`);
    return `entré sans écran (${parcours})`;
  } finally {
    await ctx.close();
    await hub.close();
  }
}, { timeout: 300_000 });
