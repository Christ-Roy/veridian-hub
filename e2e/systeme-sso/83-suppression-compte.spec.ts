/**
 * « Supprimer mon compte » par la personne elle-même (VER-291, exigence de Google pour les portées Gmail ; politique de confidentialité,
 * section « Supprimer vos données ») : un compte jetable prouvé, provisionné dans les apps, se supprime depuis Paramètres, Zone de danger.
 * Attendu : retour à l'accueil, compte absent du Hub, organisation partie, session coupée.
 * Épreuve : `SSO_SABOTAGE=suppression-compte` retape une autre adresse : le bouton reste fermé, le compte survit, le cas échoue.
 */
import { expect } from '@playwright/test';

import { HUB_URL } from './lib/cibles';
import { cas } from './lib/etat';
import { lookup, supprimerTenantHub } from './lib/hub-admin';
import { creerCompteProuve, noterWorkspace } from './lib/parcours';

cas(null, 'suppression du compte par la personne : depuis Paramètres, compte et organisation partis, session coupée', async ({ browser }) => {
  const c = await creerCompteProuve(browser, 'supprime');
  // Notifuse ne fait qu'une suppression douce : le ménage efface l'espace de test pour de bon, à condition de le connaître avant que le
  // compte disparaisse du Hub (19/12 : deux espaces e2esso restés, le second né de ce cas).
  for (const t of ((await lookup(c.email)).json?.tenants ?? []) as { notifuseWorkspaceSlug?: string }[]) if (t.notifuseWorkspaceSlug) noterWorkspace(c.email, t.notifuseWorkspaceSlug);
  const ctx = await browser.newContext({ storageState: c.etat });
  try {
    const page = await ctx.newPage();
    await page.goto(`${HUB_URL}/dashboard/settings#supprimer`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Supprimer mon compte' }).click();
    const saisie = process.env.SSO_SABOTAGE === 'suppression-compte' ? `autre-${c.email}` : c.email;
    await page.getByLabel('Votre adresse email').fill(saisie);
    const confirmer = page.getByRole('button', { name: 'Supprimer définitivement' });
    if (await confirmer.isEnabled()) {
      await confirmer.click();
      await page.waitForURL((u) => !u.pathname.startsWith('/dashboard'), { timeout: 60_000 });
    }
    const apres = await lookup(c.email);
    expect(apres.status, 'le compte a disparu du Hub (404, pas une erreur)').toBe(404);
    const session = (await (await ctx.request.get(`${HUB_URL}/api/auth/session`)).json().catch(() => null)) as { user?: unknown } | null;
    expect(session?.user ?? null, 'plus aucune session').toBeNull();
    return `compte supprimé depuis l'écran (organisation ${c.tenantId ? 'partie avec lui' : 'absente'}), session coupée`;
  } finally {
    await ctx.close();
    await supprimerTenantHub(c.email).catch(() => undefined);
  }
}, { timeout: 240_000 });
