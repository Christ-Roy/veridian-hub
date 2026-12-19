/**
 * Écran Membres sur l'appartenance `tenant_members` (16/12, décision de la parente : l'ancien modèle Workspace disparaît).
 * Mesuré en prod dans un vrai navigateur : le propriétaire invite une personne depuis l'écran Membres, et cette personne apparaît
 * dans la liste de l'espace après rechargement. Capture réelle dans `captures/membres-espace.png`.
 * Deux comptes d'essai de la batterie, jamais un client réel.
 * Épreuve : `SSO_SABOTAGE=membres-ecran` ne fait pas l'invitation : la personne n'apparaît pas, le cas doit échouer.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { expect } from '@playwright/test';

import { HUB_URL } from './lib/cibles';
import { cas } from './lib/etat';
import { contexteDe } from './lib/monde';
import { creerCompteProuve } from './lib/parcours';
import { RUN_DIR } from './lib/versions';

cas(null, 'écran Membres : une personne invitée depuis l\'écran apparaît dans la liste de l\'espace du propriétaire (tenant_members)', async ({ browser }) => {
  const proprio = await creerCompteProuve(browser, 'membres-proprio');
  const invite = await creerCompteProuve(browser, 'membres-invite');
  const ctx = await contexteDe(browser, proprio);
  const page = await ctx.newPage();

  await page.goto(`${HUB_URL}/dashboard/workspace/members`, { waitUntil: 'domcontentloaded' });
  if (process.env.SSO_SABOTAGE !== 'membres-ecran') {
    await page.locator('#invitations-adresses').fill(invite.email);
    await page.getByRole('button', { name: /^Inviter$/ }).click();
    await expect(page.getByText(/ajouté|rejoindra l'espace/).first()).toBeVisible({ timeout: 30_000 });
  }

  await page.reload({ waitUntil: 'domcontentloaded' });
  const liste = page.getByRole('list', { name: 'Membres de l\'espace' });
  await expect(liste.getByText(invite.email), 'la personne invitée est sur l\'écran Membres').toBeVisible({ timeout: 30_000 });

  mkdirSync(join(RUN_DIR, 'captures'), { recursive: true });
  // 16/12 : le propriétaire affichait « depuis le 01/01/1970 » (date fictive) ; sa date est celle de l'organisation.
  await expect(liste.getByText('01/01/1970'), 'aucune date fictive sur l\'écran Membres').toHaveCount(0);
  await page.screenshot({ path: join(RUN_DIR, 'captures', 'membres-espace.png'), fullPage: true });
  return `le propriétaire voit ${invite.email} dans la liste de son espace (capture captures/membres-espace.png)`;
});
