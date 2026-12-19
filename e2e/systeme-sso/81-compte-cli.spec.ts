/**
 * Gestes de COMPTE, de COFFRE et d'IA ouverts au CLI client (15/12, docs/CONTRAT-CLI.md, cli/exemptions.tsv), mesurés en prod par la
 * vraie CLI : `veridian login` (device flow, comme 67), puis `veridian hub <outil>` pour les lectures (adresses, méthodes de connexion,
 * coffre sans valeur, journal, IA branchée) et une écriture RÉVERSIBLE sur le compte d'essai (le nom, changé puis remis).
 * Compte d'essai neuf (jetable, retiré par le ménage). Le mail d'essai Gmail ne se vérifie pas (pas de boîte d'épreuve) : NON ABOUTI sur
 * l'arrivée ; le cas mesure seulement la réponse structurée du chemin, `provider_not_linked` pour un compte sans Gmail.
 * Épreuve : `SSO_SABOTAGE=compte-nom` ne fait pas le changement de nom : le cas doit échouer.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect } from '@playwright/test';

import { HUB_URL } from './lib/cibles';
import { cas, NonAbouti } from './lib/etat';
import { contexteDe } from './lib/monde';
import { creerCompteProuve } from './lib/parcours';

async function cliServie(dossier: string): Promise<string> {
  const r = await fetch(`${HUB_URL}/cli/veridian.mjs`, { signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new NonAbouti(`/cli/veridian.mjs : HTTP ${r.status}`);
  const chemin = join(dossier, 'veridian.mjs');
  writeFileSync(chemin, await r.text(), { mode: 0o755 });
  return chemin;
}

type Sortie = { code: number | null; texte: string };
function lancer(cli: string, home: string, args: string[], surLigne?: (l: string) => void): Promise<Sortie> {
  return new Promise((ok) => {
    const p = spawn(process.execPath, [cli, '--hub', HUB_URL, ...args], { env: { PATH: process.env.PATH ?? '', HOME: home } });
    let texte = '';
    const lire = (d: Buffer) => {
      const s = d.toString();
      texte += s;
      s.split('\n').forEach((l) => surLigne?.(l));
    };
    p.stdout.on('data', lire);
    p.stderr.on('data', lire);
    const borne = setTimeout(() => p.kill('SIGTERM'), 120_000);
    p.on('exit', (code) => {
      clearTimeout(borne);
      ok({ code, texte });
    });
  });
}

/** Une sortie JSON de `veridian hub <outil>` : la forme même de la réponse, jamais un texte qu'on cherche. */
/** La CLI écrit une erreur d'outil sur stderr, préfixée par « veridian : » : le JSON commence au premier « { ». */
const json = (s: Sortie): Record<string, unknown> => {
  const debut = s.texte.indexOf('{');
  try {
    return JSON.parse(debut >= 0 ? s.texte.slice(debut).trim() : '') as Record<string, unknown>;
  } catch {
    throw new Error(`sortie non JSON (code ${s.code}) : ${s.texte.slice(0, 200)}`);
  }
};

/** Aucune clé « valeur », « cle », « cle_scellee » ni « secret » ne doit apparaître à aucun niveau. */
function sansValeur(o: unknown, chemin = ''): string[] {
  if (Array.isArray(o)) return o.flatMap((x, i) => sansValeur(x, `${chemin}[${i}]`));
  if (o && typeof o === 'object') {
    return Object.entries(o).flatMap(([k, v]) => (/^(valeur|cle|cle_scellee|secret|access_token|refresh_token)$/i.test(k) ? [`${chemin}.${k}`] : []).concat(sansValeur(v, `${chemin}.${k}`)));
  }
  return [];
}

cas(null, 'compte, coffre et IA par la CLI client : lectures sans secret, nom changé puis remis, mail d\'essai refusé proprement', async ({ browser }) => {
  const E = await creerCompteProuve(browser, 'compte-cli');
  const ctx = await contexteDe(browser, E);
  const home = mkdtempSync(join(tmpdir(), 'veridian-compte-cli-'));
  mkdirSync(join(home, '.config', 'veridian'), { recursive: true });
  const cli = await cliServie(home);

  // Connexion par code, comme la batterie 67 : la CLI affiche, le navigateur valide.
  let code: string | null = null;
  let adresse: string | null = null;
  const login = lancer(cli, home, ['login'], (l) => {
    const c = l.match(/Code\s*:\s*([A-Z0-9]{4}-[A-Z0-9]{4})/);
    if (c) code = c[1];
    const a = l.match(/Ou directement\s*:\s*(\S+)/);
    if (a) adresse = a[1];
  });
  for (let i = 0; i < 60 && !(code && adresse); i++) await new Promise((r) => setTimeout(r, 500));
  if (!code || !adresse) throw new NonAbouti('la CLI n\'a affiché ni code ni adresse');
  const page = await ctx.newPage();
  await page.goto(adresse, { waitUntil: 'domcontentloaded' });
  await expect(page.getByText(code)).toBeVisible({ timeout: 30_000 });
  await page.locator('button[name="decision"][value="autoriser"]').click();
  await page.waitForLoadState('domcontentloaded');
  const l = await login;
  expect(l.code, `veridian login : ${l.texte.slice(-200)}`).toBe(0);

  // 1. Lectures : adresses, méthodes de connexion, IA branchée, coffre et journal (sans valeur).
  const adresses = json(await lancer(cli, home, ['hub', 'adresses_lister']));
  expect(adresses.principale, 'adresse principale du compte').toBe(E.email);
  const methodes = await lancer(cli, home, ['hub', 'methodes_connexion']);
  expect(methodes.code).toBe(0);
  expect(sansValeur(json(methodes)), 'méthodes de connexion sans jeton').toEqual([]);
  const ia = json(await lancer(cli, home, ['hub', 'ia_branchements']));
  expect(sansValeur(ia), 'IA branchée sans clé').toEqual([]);
  const coffre = await lancer(cli, home, ['hub', 'coffre_lister']);
  // Compte neuf : pas d'organisation, donc refus propre (espace demandé) ou liste vide ; jamais de valeur dans les deux cas.
  expect(sansValeur(coffre.texte.trim().startsWith('{') ? JSON.parse(coffre.texte) : {}), 'coffre sans valeur').toEqual([]);

  // 2. Écriture réversible : le nom affiché change, puis revient. Un sabotage saute le changement : le cas doit échouer.
  const avant = json(await lancer(cli, home, ['hub', 'mon_compte'])).nom as string | undefined;
  const nouveau = `Test CLI ${Date.now().toString(36)}`;
  if (process.env.SSO_SABOTAGE !== 'compte-nom') {
    const r = json(await lancer(cli, home, ['hub', 'nom_modifier', '--nom', nouveau]));
    expect(r.ok, 'nom_modifier rend ok').toBe(true);
  }
  const apres = json(await lancer(cli, home, ['hub', 'mon_compte'])).nom;
  expect(apres, 'le nom affiché a changé').toBe(nouveau);
  await lancer(cli, home, ['hub', 'nom_modifier', '--nom', avant ?? 'Compte de test']);

  // 3. Mail d'essai : un compte sans Gmail relié reçoit une réponse structurée. L'arrivée du mail n'est pas mesurée (NON ABOUTI).
  const essai = json(await lancer(cli, home, ['hub', 'gmail_essai']));
  expect(essai.error, 'compte sans Gmail : refus structuré').toBe('provider_not_linked');
  throw new NonAbouti('arrivée du mail d\'essai non vérifiée : pas de boîte d\'épreuve (e2e/systeme-sso/lib/boite.ts)');
});
