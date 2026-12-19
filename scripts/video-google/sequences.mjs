#!/usr/bin/env node
// Séquences automatisées de la vidéo de vérification Google (VER-296, docs/DOSSIER-GOOGLE-ENVOI.md) : page d'accueil, politique de
// confidentialité, CGU. Navigateur en anglais, 1920 × 1080, sans connexion ; aucune donnée personnelle à l'écran.
// Usage : lourd --navigateur node scripts/video-google/sequences.mjs > sortie.txt
//         python3 scripts/video-google/decoder.py sortie.txt <dossier>   (une ligne @@VID <nom>.webm <base64> par séquence)
// Sortie 0 = trois séquences filmées, 1 = une ancre attendue introuvable.
const { chromium } = await import('@playwright/test');
import { readFileSync, readdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const TAILLE = { width: 1920, height: 1080 };
const SEQUENCES = [
  { nom: '1-accueil', url: 'https://veridian.site/', ancres: ['#plateforme'] },
  { nom: '2-confidentialite', url: 'https://veridian.site/confidentialite', ancres: ['#donnees-google', '#limited-use', '#supprimer'] },
  { nom: '3-conditions', url: 'https://app.veridian.site/terms', ancres: ['#envoi-emails'] },
];
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** Défilement doux jusqu'à l'élément, pour que le relecteur suive à l'œil. */
async function glisserVers(p, selecteur) {
  const cible = await p.locator(selecteur).first().evaluate((e) => e.getBoundingClientRect().top + window.scrollY - 120).catch(() => null);
  if (cible === null) return false;
  const depart = await p.evaluate(() => window.scrollY);
  const pas = 40;
  for (let i = 1; i <= pas; i++) {
    await p.evaluate((y) => window.scrollTo(0, y), depart + ((cible - depart) * i) / pas);
    await pause(60);
  }
  return true;
}

// Argument facultatif : ne filmer que les séquences dont le nom contient ce texte (reprise d'une séquence).
const FILTRE = process.argv[2] ?? '';
const navigateur = await chromium.launch();
let code = 0;
try {
  for (const s of SEQUENCES.filter((x) => x.nom.includes(FILTRE))) {
    const dir = mkdtempSync(path.join(tmpdir(), 'video-'));
    const ctx = await navigateur.newContext({ locale: 'en-US', viewport: TAILLE, recordVideo: { dir, size: TAILLE } });
    const p = await ctx.newPage();
    await p.goto(s.url, { waitUntil: 'networkidle' });
    // Bandeau de cookies : le choix le plus protecteur (refus), sinon on le laisse.
    await p.getByRole('button', { name: /refuser|tout refuser|reject/i }).first().click({ timeout: 2000 }).catch(() => null);
    await pause(2500);
    for (const a of s.ancres) {
      if (!(await glisserVers(p, a))) { console.log(`@@ECHEC ${s.nom} : ancre ${a} introuvable`); code = 1; }
      await pause(4000);
    }
    await ctx.close();
    const fichier = readdirSync(dir).find((f) => f.endsWith('.webm'));
    if (!fichier) { console.log(`@@ECHEC ${s.nom} : aucune vidéo`); code = 1; continue; }
    console.log(`@@VID ${s.nom}.webm ${readFileSync(path.join(dir, fichier)).toString('base64')}`);
  }
} finally {
  await navigateur.close();
}
process.exit(code);
