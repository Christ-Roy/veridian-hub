/**
 * La page « Assistants IA » (/dashboard/ia) se rend vraiment, onglets compris, dans un vrai navigateur avec un compte d'essai.
 * Pourquoi (Robert, 12/12) : elle affichait « Une erreur est survenue » en prod ; la cause (une fonction d'un fichier client appelée
 * par la page serveur) ne se voit qu'à l'exécution, ni au build, ni aux types, ni aux tests unitaires.
 * Chaque onglet (`?onglet=mcp|cli|kit`) est ouvert par son adresse et doit montrer son contenu. Captures : `.run/captures/72-*.png`.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { expect } from '@playwright/test';

import { HUB_URL } from './lib/cibles';
import { cas } from './lib/etat';
import { contexteDe } from './lib/monde';
import { creerCompteProuve } from './lib/parcours';
import { RUN_DIR } from './lib/versions';

const CAPTURES = join(RUN_DIR, 'captures');
const ONGLETS: { id: string; libelle: RegExp }[] = [
  { id: 'mcp', libelle: /Assistant IA \(MCP\)/ },
  { id: 'cli', libelle: /Terminal \(CLI\)/ },
  { id: 'kit', libelle: /Kit agent/ },
];

cas(null, 'page Assistants IA : rendue sans erreur, chaque onglet ouvert par son adresse', async ({ browser }) => {
  mkdirSync(CAPTURES, { recursive: true });
  const C = await creerCompteProuve(browser, 'pageia');
  const ctx = await contexteDe(browser, C);
  try {
    const page = await ctx.newPage();
    for (const o of ONGLETS) {
      await page.goto(`${HUB_URL}/dashboard/ia?onglet=${o.id}`, { waitUntil: 'domcontentloaded', timeout: 45_000 });
      await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
      await page.screenshot({ path: join(CAPTURES, `72-${o.id}.png`), fullPage: false });
      await expect(page.getByText('Une erreur est survenue'), `onglet ${o.id} : page en erreur`).toHaveCount(0);
      await expect(page.getByRole('tab', { name: o.libelle }), `onglet ${o.id} : présent`).toBeVisible({ timeout: 20_000 });
      await expect(page.getByRole('tab', { name: o.libelle }), `onglet ${o.id} : actif par son adresse`).toHaveAttribute('aria-selected', 'true');
    }
    return 'MCP, CLI et kit agent rendus, chacun actif par son adresse';
  } finally {
    await ctx.close().catch(() => {});
  }
}, { timeout: 300_000 });
