#!/usr/bin/env node
// Captures des pages publiques déposées chez Google (VER-296) : section plateforme de l'accueil, clause Limited Use et section de
// suppression de la politique, et le renvoi de app.veridian.site/privacy. Aucune connexion, rien n'est écrit.
// Usage : lourd --navigateur --sans-deps node scripts/captures-verification-google.mjs > sortie.txt
//         node scripts/captures-connexion.mjs --decoder sortie.txt <dossier>
// Sortie 0 = tout vu, 1 = un élément attendu introuvable.
const { chromium } = await import('@playwright/test');
const navigateur = await chromium.launch();
const p = await (await navigateur.newContext({ locale: 'fr-FR', viewport: { width: 1280, height: 900 } })).newPage();
const img = async (nom, cible) => console.log(`@@IMG ${nom}.png ${(await cible.screenshot({ animations: 'disabled' })).toString('base64')}`);
let ok = true;
try {
  await p.goto('https://veridian.site/', { waitUntil: 'networkidle' });
  const plateforme = p.locator('#plateforme');
  if (await plateforme.count()) { await plateforme.scrollIntoViewIfNeeded(); await p.waitForTimeout(800); await img('accueil-plateforme', plateforme); }
  else { console.log('@@ECHEC section #plateforme absente'); ok = false; }
  await p.goto('https://veridian.site/confidentialite', { waitUntil: 'networkidle' });
  for (const id of ['donnees-google', 'supprimer']) {
    const s = p.locator(`#${id}`);
    if (await s.count()) { await s.scrollIntoViewIfNeeded(); await p.waitForTimeout(500); await img(`confidentialite-${id}`, s); }
    else { console.log(`@@ECHEC section #${id} absente`); ok = false; }
  }
  const r = await p.goto('https://app.veridian.site/privacy', { waitUntil: 'domcontentloaded' });
  console.log(`@@INFO app.veridian.site/privacy arrive sur ${p.url()} (HTTP ${r?.status()})`);
  if (!p.url().startsWith('https://veridian.site/confidentialite')) { console.log('@@ECHEC /privacy ne renvoie pas vers la politique unique'); ok = false; }
} finally {
  await navigateur.close();
}
process.exit(ok ? 0 : 1);
