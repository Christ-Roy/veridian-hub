#!/usr/bin/env node
// Captures des outils d'une organisation dans le Hub (cartes du tableau de bord et menu « Mes applications »), desktop et mobile, pour juger
// leurs icônes avant et après (18/12). Compte d'audit seulement, jamais un client.
// Usage : LIEN_SESSION="$(hub open audit-ui@veridian.site --app hub --raison captures | tail -1)" \
//           lourd --navigateur --sans-deps --secrets LIEN_SESSION node scripts/captures-outils.mjs [etiquette] > sortie.txt
//         node scripts/captures-connexion.mjs --decoder sortie.txt <dossier>
// Le lien est à usage unique : une seule ouverture, la session est reprise pour la vue mobile.
// Sortie 0 = captures faites, 1 = un élément attendu introuvable, 2 = session non ouverte.
const { chromium } = await import('@playwright/test');
const TAG = process.argv[2] ?? 'capture';
const LIEN = process.env.LIEN_SESSION ?? '';
if (!/^https:\/\/[^ ]+$/.test(LIEN)) {
  console.log('@@ECHEC LIEN_SESSION absent');
  process.exit(2);
}
const VUES = {
  desktop: { viewport: { width: 1440, height: 900 } },
  mobile: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};
const img = async (nom, cible) => console.log(`@@IMG ${TAG}-${nom}.png ${(await cible.screenshot({ animations: 'disabled' })).toString('base64')}`);

const navigateur = await chromium.launch();
let etat;
try {
  for (const [nom, opts] of Object.entries(VUES)) {
    const ctx = await navigateur.newContext({ locale: 'fr-FR', ...opts, ...(etat ? { storageState: etat } : {}) });
    const p = await ctx.newPage();
    if (!etat) {
      await p.goto(LIEN, { waitUntil: 'networkidle' }).catch(() => null);
      if (!p.url().includes('/dashboard')) { console.log(`@@ECHEC session non ouverte (arrivé sur ${new URL(p.url()).pathname})`); process.exit(2); }
      etat = await ctx.storageState();
    }
    await p.goto(new URL('/dashboard', LIEN).toString(), { waitUntil: 'networkidle' });
    await p.waitForTimeout(1500);
    const section = p.locator('section[aria-label^="Outils de"]').first();
    if (!(await section.count())) { console.log(`@@ECHEC ${nom} : section « Outils de » introuvable`); process.exitCode = 1; await ctx.close(); continue; }
    await section.scrollIntoViewIfNeeded();
    await img(`${nom}-cartes`, section);
    const bouton = p.getByRole('button', { name: /Changer d'application/ });
    if (await bouton.isVisible().catch(() => false)) {
      await p.evaluate(() => window.scrollTo(0, 0));
      await bouton.click();
      const menu = p.getByRole('navigation', { name: 'Applications Veridian' });
      await menu.waitFor();
      await p.waitForTimeout(800);
      await img(`${nom}-menu`, menu);
      const marques = await menu.locator('[data-marque]').evaluateAll((l) => l.map((e) => e.getAttribute('data-marque')));
      console.log(`@@INFO ${nom} menu : ${marques.join(',') || '(aucune icône marquée)'}`);
    } else console.log(`@@INFO ${nom} : bouton « Mes applications » non visible`);
    const cartes = await section.locator('[data-marque]').evaluateAll((l) => l.map((e) => e.getAttribute('data-marque')));
    console.log(`@@INFO ${nom} cartes : ${cartes.join(',') || '(aucune icône marquée)'}`);
    await ctx.close();
  }
} finally {
  await navigateur.close();
}
