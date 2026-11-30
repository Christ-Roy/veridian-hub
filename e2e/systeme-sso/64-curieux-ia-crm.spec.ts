/**
 * Le curieux et son IA (parente, 30/11, correctif de fond de VER-279 : « un vrai parcours de curieux sur un compte de test »).
 * Compte prouvé neuf, aucune activation, aucun geste d'admin :
 *   1. son IA (porte MCP) ne voit PAS le CRM tant qu'aucun espace n'existe (usage « action » : espace noté au Hub, jamais supposé) ;
 *   2. il ouvre son CRM en cliquant la carte du tableau de bord : le rebond crée l'espace et l'y fait entrer ;
 *   3. son IA voit alors le CRM dans `chercher_outils`, avec ses outils.
 * Épreuve : `SSO_SABOTAGE=curieux-sans-clic` saute le clic : le CRM doit rester invisible, le cas doit échouer.
 */
import { expect } from '@playwright/test';

import { APP_URL, HUB_URL } from './lib/cibles';
import { cas, NonAbouti } from './lib/etat';
import { lookup } from './lib/hub-admin';
import { obtenirJetonMcp, outil } from './lib/mcp';
import { contexteDe } from './lib/monde';
import { creerCompteProuve, noterEspaceTwenty } from './lib/parcours';

type Trouve = { apps?: string[]; outils?: { nom: string; app?: string }[] };

cas(null, 'curieux : il ouvre son CRM depuis le tableau de bord, puis son IA voit le CRM dans chercher_outils', async ({ browser }) => {
  const C = await creerCompteProuve(browser, 'curieux');
  const jeton = await obtenirJetonMcp(browser, C, 'TEST CURIEUX');
  const voit = async () => {
    const r = await outil(jeton, 'chercher_outils', { besoin: 'lire les sociétés', app: 'twenty' });
    const j = JSON.parse(r.texte) as Trouve;
    return { crm: (j.apps ?? []).includes('twenty'), outils: (j.outils ?? []).filter((o) => o.app === 'twenty' || o.nom.startsWith('twenty.')).length, brut: r.texte.slice(0, 300) };
  };

  const avant = await voit();
  expect(avant.crm, `avant le clic, aucun espace : le CRM est invisible à son IA (${avant.brut})`).toBe(false);

  if (process.env.SSO_SABOTAGE !== 'curieux-sans-clic') {
    const ctx = await contexteDe(browser, C);
    try {
      const page = await ctx.newPage();
      await page.goto(`${HUB_URL}/dashboard`, { waitUntil: 'domcontentloaded' });
      const carte = page.locator(`a[href*="${encodeURIComponent(new URL(APP_URL.twenty).origin)}"]`).first();
      if ((await carte.count()) === 0) throw new NonAbouti('aucune carte CRM sur le tableau de bord de ce compte');
      const hote = new URL(APP_URL.twenty).host;
      await Promise.all([page.waitForURL((u) => u.host === hote || /\/auth\/bounce\/error/.test(u.pathname), { timeout: 90_000 }), carte.click()]);
      expect(new URL(page.url()).host, `le clic mène au CRM : ${page.url().slice(0, 160)}`).toBe(hote);
    } finally {
      await ctx.close();
    }
    const t = (await lookup(C.email)).json?.tenants?.[0];
    if (t?.id) noterEspaceTwenty(C.email, t.id);
  }

  const apres = await voit();
  expect([apres.crm, apres.outils > 0], `après le clic, son IA voit le CRM et ses outils (${apres.brut})`).toEqual([true, true]);
  return `avant : CRM invisible ; clic sur la carte → CRM ; après : CRM visible, ${apres.outils} outil(s) trouvé(s)`;
}, { timeout: 300_000 });
