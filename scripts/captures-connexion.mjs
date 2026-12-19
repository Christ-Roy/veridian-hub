#!/usr/bin/env node
// Captures de la page de connexion du Hub, desktop et mobile, pour juger un changement d'écran avant et après (16/12).
// Usage : lourd --navigateur node scripts/captures-connexion.mjs [base] [etiquette] [adresse] > sortie.txt
// Avec une adresse (boîte de contrôle uniquement, jamais un client), la 3e capture demande un vrai code : l'écran de saisie.
// Rien n'est rapatrié par lourd : chaque image sort en base64 sur stdout (« @@IMG nom données »),
// décodée au bastion par : node scripts/captures-connexion.mjs --decoder sortie.txt <dossier>.
// Sortie 0 = toutes les captures faites, 1 = un état attendu introuvable, 2 = page injoignable.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

if (process.argv[2] === '--decoder') {
  const [, , , fichier, dossier] = process.argv;
  mkdirSync(dossier, { recursive: true });
  for (const l of readFileSync(fichier, 'utf8').split('\n')) {
    if (l.startsWith('@@IMG ')) {
      const [, nom, donnees] = l.split(' ');
      writeFileSync(join(dossier, nom), Buffer.from(donnees, 'base64'));
      console.log('écrit', join(dossier, nom));
    } else if (l.startsWith('@@INFO ') || l.startsWith('@@ECHEC ')) console.log(l);
  }
  process.exit(0);
}

const { chromium } = await import('@playwright/test');
const BASE = process.argv[2] ?? 'https://app.veridian.site';
const TAG = process.argv[3] ?? 'capture';
const ADRESSE = process.argv[4] ?? '';
const VUES = {
  desktop: { viewport: { width: 1440, height: 900 } },
  mobile: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};
let code = 0;
const navigateur = await chromium.launch();
try {
  for (const [nom, opts] of Object.entries(VUES)) {
    const ctx = await navigateur.newContext({ locale: 'fr-FR', ...opts });
    const p = await ctx.newPage();
    const r = await p.goto(`${BASE}/login`, { waitUntil: 'networkidle' }).catch(() => null);
    if (!r || !r.ok()) { console.log(`@@ECHEC ${nom} page injoignable (${r?.status() ?? 'réseau'})`); process.exitCode = 2; await ctx.close(); continue; }
    await p.waitForTimeout(1500);
    const cliche = async (etat) => {
      const png = await p.screenshot({ fullPage: false });
      console.log(`@@IMG ${TAG}-${nom}-${etat}.png ${png.toString('base64')}`);
      const h = await p.evaluate(() => document.documentElement.scrollHeight);
      const principaux = await p.locator('form button[type="submit"]:visible').count();
      console.log(`@@INFO ${nom} ${etat} hauteur_page=${h} fenetre=${opts.viewport.height} boutons_principaux_visibles=${principaux}`);
    };
    await cliche('1-connexion');
    const lien = p.getByText(/recevoir un code par mail/i).first();
    if (!(await lien.count())) { console.log(`@@ECHEC ${nom} « Recevoir un code par mail » introuvable`); code = 1; await ctx.close(); continue; }
    await lien.click();
    await p.waitForTimeout(800);
    await cliche('2-code');
    if (ADRESSE && nom === 'mobile') {
      await p.locator('input[type="email"]:visible').last().fill(ADRESSE);
      await p.getByRole('button', { name: /recevoir mon code/i }).click();
      const saisie = await p.getByLabel(/code à 6 chiffres/i).waitFor({ timeout: 20000 }).then(() => true, () => false);
      if (!saisie) { console.log(`@@ECHEC ${nom} écran de saisie du code absent`); code = 1; } else await cliche('3-saisie');
    }
    await ctx.close();
  }
} finally {
  await navigateur.close();
}
if (code) process.exitCode = code;
