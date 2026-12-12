/**
 * Kit agent sur machine vierge (VER-285), le côté HUMAIN de l'épreuve. Un agent neuf, sans contexte, ne reçoit que la phrase
 * « Installe le kit Veridian : lis https://app.veridian.site/llms.txt » et travaille dans un conteneur vierge (lourd, HOME neuf,
 * aucun dépôt) ; quand `veridian login` lui affiche une adresse et un code, il les transmet, et ce cas les valide comme le ferait
 * la personne : un compte d'essai neuf, prouvé, dans un vrai navigateur, sur /oauth/device. Aucun jeton de Robert, aucune clé.
 * Entrées : KIT_CODE (le code affiché, ABCD-1234). Le cas garde ensuite le compte vivant jusqu'à ce que `.run/kit-fini` existe
 * (l'agent a fini : kit install, whoami), 25 min au plus, puis le ménage de la batterie le retire.
 * Captures : `.run/captures/69-*.png`. Épreuve : `SSO_SABOTAGE=kit-refuse` clique « Refuser » : l'agent doit voir sa connexion refusée.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect } from '@playwright/test';

import { HUB_URL } from './lib/cibles';
import { cas, NonAbouti } from './lib/etat';
import { contexteDe } from './lib/monde';
import { creerCompteProuve } from './lib/parcours';
import { RUN_DIR } from './lib/versions';

const CAPTURES = join(RUN_DIR, 'captures');

cas(null, 'kit agent sur machine vierge : le code affiché à l\'agent est validé par un compte d\'essai dans un vrai navigateur', async ({ browser }) => {
  const code = (process.env.KIT_CODE ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) throw new NonAbouti('KIT_CODE absent ou mal formé : le code que l\'agent a reçu de `veridian login`');
  mkdirSync(CAPTURES, { recursive: true });
  const E = await creerCompteProuve(browser, 'kit');
  writeFileSync(join(RUN_DIR, 'kit-compte.txt'), `${E.email}\n`);
  const ctx = await contexteDe(browser, E);
  try {
    const page = await ctx.newPage();
    await page.goto(`${HUB_URL}/oauth/device?user_code=${encodeURIComponent(code)}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByText(code), 'le code de l\'agent est celui de la page').toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: join(CAPTURES, '69-validation.png'), fullPage: true });
    const choix = process.env.SSO_SABOTAGE === 'kit-refuse' ? 'refuser' : 'autoriser';
    await page.locator(`button[name="decision"][value="${choix}"]`).click();
    await page.waitForLoadState('domcontentloaded');
    await page.screenshot({ path: join(CAPTURES, '69-valide.png'), fullPage: true });
    // Le compte doit vivre jusqu'au bout de l'épreuve de l'agent (kit install, whoami) : le ménage de fin de batterie le retire.
    const fin = join(RUN_DIR, 'kit-fini');
    for (let i = 0; i < 300 && !existsSync(fin); i++) await new Promise((r) => setTimeout(r, 5_000));
    if (!existsSync(fin)) throw new NonAbouti('l\'agent n\'a pas fini dans les 25 minutes (.run/kit-fini absent)');
    return `code ${code} validé par ${E.email.replace(/@.*/, '@…')} ; épreuve de l'agent terminée`;
  } finally {
    await ctx.close().catch(() => {});
  }
}, { timeout: 1_800_000 });
