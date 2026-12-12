/**
 * Le CRM entre par l'OIDC du Hub (VER-275, veridian-crm-repo VERIDIAN-PATCHES.md), mesuré en prod dans un vrai navigateur :
 * A. session Hub ouverte, l'adresse du CRM tapée : arrivée dans l'espace sans écran, PAR `/oidc/auth` (prompt=none), jamais par le rebond ;
 * B. sans session Hub : la connexion silencieuse revient en `login_required`, page locale « Connexion requise » et un seul bouton, sans boucle ;
 * C. « Se déconnecter partout » au Hub : le cookie du CRM, gardé à part, ne vaut plus rien (back-channel).
 * L'espace se crée d'abord par la première ouverture depuis le Hub (ouvrirApp). Captures : `.run/captures/74-*.png`.
 * Épreuve : `SSO_SABOTAGE=oidc-crm-sans-hub` ouvre A sans session Hub : il doit échouer.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import type { Browser, BrowserContext, Page } from '@playwright/test';

import { APP_URL, HUB_URL } from './lib/cibles';
import { cas } from './lib/etat';
import { contexteDe } from './lib/monde';
import { creerCompteProuve, ouvrirApp } from './lib/parcours';
import { RUN_DIR } from './lib/versions';

const C = APP_URL.twenty;
const CAPTURES = join(RUN_DIR, 'captures');
const sabotage = process.env.SSO_SABOTAGE ?? '';
const racine = new URL(C).hostname;
const duCrm = (u: URL) => u.hostname === racine || u.hostname.endsWith(`.${racine}`);

async function capturer(page: Page, nom: string) {
  mkdirSync(CAPTURES, { recursive: true });
  await page.screenshot({ path: join(CAPTURES, `74-${nom}.png`), fullPage: false }).catch(() => undefined);
}

/** La personne de la session CRM, lue sur l'hôte de l'espace (jamais le seul 200). */
const emailCrm = async (page: Page) =>
  page
    .evaluate(async () => {
      const r = await fetch('/metadata', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json', 'x-twenty-session-cookie': '1' },
        body: JSON.stringify({ query: '{currentUser{email}}' }),
      });
      const j = (await r.json().catch(() => null)) as { data?: { currentUser?: { email?: string } } } | null;
      return j?.data?.currentUser?.email ?? null;
    })
    .catch(() => null);

/**
 * La session d'un contexte, lue par REQUÊTE avec son seul jar (`__Host-twenty-session`, host-only sur l'espace), sans jamais charger le front :
 * sans les jetons du localStorage, le front se croit déconnecté, part sur /welcome et peut révoquer la session lui-même (CRM, 12/12), ce qui
 * rendrait C muet avant la coupure, ou vert sans que le back-channel y soit pour rien.
 */
const emailParRequete = async (ctx: BrowserContext, origine: string) =>
  ctx.request
    .post(`${origine}/metadata`, {
      headers: { 'content-type': 'application/json', 'x-twenty-session-cookie': '1', origin: origine },
      data: { query: '{currentUser{email}}' },
      timeout: 15_000,
    })
    .then((r) => r.json().catch(() => null))
    .then((j) => (j as { data?: { currentUser?: { email?: string } } } | null)?.data?.currentUser?.email ?? null)
    .catch(() => null);

/** Seuls les cookies du Hub : une session CRM restée ferait passer A sans OIDC. */
async function hubSeul(browser: Browser, ctxHub: BrowserContext) {
  const etat = await ctxHub.storageState();
  const hub = new URL(HUB_URL).hostname;
  return browser.newContext({ storageState: { cookies: etat.cookies.filter((c) => c.domain.replace(/^\./, '') === hub), origins: [] } });
}

/** Tape l'adresse du CRM ; rend les URL traversées (navigations, redirections comprises). */
async function entrer(ctx: BrowserContext) {
  const page = await ctx.newPage();
  const vues: string[] = [];
  page.on('request', (r) => r.isNavigationRequest() && vues.push(r.url().split('?')[0]));
  await page.goto(`${C}/`, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => undefined);
  await page
    .waitForURL((u) => duCrm(u) && !u.pathname.startsWith('/auth/') && u.pathname !== '/welcome' && u.pathname !== '/verify' && u.hostname !== racine, { timeout: 45_000 })
    .catch(() => undefined);
  await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
  return { page, vues, parcours: vues.map((u) => new URL(u).host + new URL(u).pathname).join(' → ') };
}

/** Compte prouvé avec son espace CRM, créé par la première ouverture depuis le Hub. */
async function compteAvecEspace(browser: Browser, etiquette: string) {
  const A = await creerCompteProuve(browser, etiquette);
  const hub = await contexteDe(browser, A);
  await ouvrirApp(hub, 'twenty');
  return { A, hub };
}

cas('twenty', 'A. session Hub ouverte : le CRM ouvre sa session par /oidc/auth (prompt=none), sans écran ni rebond', async ({ browser }) => {
  const { A, hub } = await compteAvecEspace(browser, 'crmoidca');
  const ctx = sabotage === 'oidc-crm-sans-hub' ? await browser.newContext() : await hubSeul(browser, hub);
  try {
    const { page, vues, parcours } = await entrer(ctx);
    await capturer(page, 'connexion-silencieuse');
    const qui = await emailCrm(page);
    if (!vues.some((u) => u.startsWith(`${HUB_URL}/oidc/auth`))) throw new Error(`pas passé par /oidc/auth (${parcours})`);
    if (vues.some((u) => u.includes('/api/auth/bounce/'))) throw new Error(`passé par l'ancien rebond (${parcours})`);
    if (!vues.some((u) => u.includes('/auth/hub/retour'))) throw new Error(`pas de retour OIDC côté CRM (${parcours})`);
    if (new URL(page.url()).pathname === '/welcome') throw new Error(`page de connexion affichée (${parcours})`);
    if ((qui ?? '').toLowerCase() !== A.email.toLowerCase()) throw new Error(`session CRM absente ou d'un autre compte (${qui ?? 'aucune'} ; ${parcours})`);
    return `parcours ${parcours} ; session lue dans l'espace`;
  } finally {
    await ctx.close();
    await hub.close();
  }
}, { timeout: 240_000 });

cas('twenty', 'B. sans session Hub : login_required finit sur la page locale « Se connecter », sans erreur ni boucle', async ({ browser }) => {
  const ctx = await browser.newContext();
  try {
    const page = await ctx.newPage();
    const vues: string[] = [];
    page.on('request', (r) => r.isNavigationRequest() && vues.push(r.url().split('?')[0]));
    await page.goto(`${C}/`, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => undefined);
    await page.waitForURL((u) => duCrm(u) && u.pathname === '/auth/hub/retour', { timeout: 45_000 }).catch(() => undefined);
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
    await capturer(page, 'sans-session-hub');
    const parcours = vues.map((u) => new URL(u).host + new URL(u).pathname).join(' → ');
    if (!vues.some((u) => u.startsWith(`${HUB_URL}/oidc/auth`))) throw new Error(`pas de tentative silencieuse par /oidc/auth (${parcours})`);
    if (vues.filter((u) => u.startsWith(`${HUB_URL}/oidc/auth`)).length > 1) throw new Error(`plus d'une tentative silencieuse : boucle (${parcours})`);
    if (new URL(page.url()).pathname !== '/auth/hub/retour') throw new Error(`pas sur la page locale du CRM (${page.url().split('?')[0]} ; ${parcours})`);
    if (!(await page.getByText('Connexion requise').count())) throw new Error(`la page locale n'est pas celle de login_required (${parcours})`);
    const bouton = page.getByRole('link', { name: 'Se connecter' }).or(page.getByRole('button', { name: 'Se connecter' }));
    if ((await bouton.count()) !== 1) throw new Error(`bouton « Se connecter » absent ou multiple (${await bouton.count()})`);
    if (await emailCrm(page)) throw new Error('une session CRM existe sans session Hub');
    return `parcours ${parcours} ; page locale avec un seul bouton`;
  } finally {
    await ctx.close();
  }
}, { timeout: 180_000 });

cas('twenty', 'C. « Se déconnecter partout » au Hub : le cookie du CRM, gardé à part, ne vaut plus rien (back-channel)', async ({ browser }) => {
  const { hub } = await compteAvecEspace(browser, 'crmoidcc');
  const ctx = await hubSeul(browser, hub);
  let garde: BrowserContext | null = null;
  try {
    const { page } = await entrer(ctx);
    if (!(await emailCrm(page))) throw new Error('pas de session CRM au départ : rien à juger');
    const espace = new URL(page.url()).origin;
    const etat = await ctx.storageState();
    garde = await browser.newContext({ storageState: { cookies: etat.cookies.filter((c) => duCrm(new URL(`https://${c.domain.replace(/^\./, '')}`))), origins: [] } });
    if (!(await emailParRequete(garde, espace))) throw new Error('le cookie gardé à part n\'ouvre pas le CRM avant la coupure : rien à juger');
    const hp = await ctx.newPage();
    await hp.goto(`${HUB_URL}/dashboard`, { waitUntil: 'domcontentloaded' });
    const statut = await hp.evaluate(async () => (await fetch('/api/account/sessions/revoke-all', { method: 'POST' })).status);
    if (statut !== 200) throw new Error(`« se déconnecter partout » refusé par le Hub (HTTP ${statut})`);
    let apres: string | null = 'x';
    for (let i = 0; i < 15 && apres; i++) {
      await new Promise((f) => setTimeout(f, 1_000));
      apres = await emailParRequete(garde, espace);
    }
    // Capture de fin seulement, APRÈS la lecture : le front chargé ici ne peut plus fausser le verdict.
    const g = await garde.newPage();
    await g.goto(`${espace}/`, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
    await g.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
    await capturer(g, 'deconnexion-partout');
    if (apres) throw new Error(`le cookie du CRM vaut encore une session après « partout » (${apres})`);
    return `cookie gardé à part refusé après « se déconnecter partout » ; page finale ${new URL(g.url()).pathname}`;
  } finally {
    await garde?.close();
    await ctx.close();
    await hub.close();
  }
}, { timeout: 240_000 });
