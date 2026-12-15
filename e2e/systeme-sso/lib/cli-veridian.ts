/**
 * La vraie CLI `veridian`, servie par le Hub, lancée comme une personne : `veridian login` validé dans le navigateur de cette personne
 * (device flow, docs/CONTRAT-CLI.md §7), puis ses commandes. Partagé par les cas qui prouvent la CLI en prod (77, 80).
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, type Browser } from '@playwright/test';

import { HUB_URL } from './cibles';
import { NonAbouti } from './etat';
import { contexteDe } from './monde';
import type { Compte } from './parcours';

export type Sortie = { code: number | null; texte: string };

export function lancer(cli: string, home: string, args: string[], surLigne?: (l: string) => void): Promise<Sortie> {
  return new Promise((ok) => {
    const p = spawn(process.execPath, [cli, '--hub', HUB_URL, ...args], { env: { PATH: process.env.PATH ?? '', HOME: home } });
    let texte = '';
    const lire = (d: Buffer) => { const s = d.toString(); texte += s; s.split('\n').forEach((l) => surLigne?.(l)); };
    p.stdout.on('data', lire);
    p.stderr.on('data', lire);
    const borne = setTimeout(() => p.kill('SIGTERM'), 180_000);
    p.on('exit', (code) => { clearTimeout(borne); ok({ code, texte }); });
  });
}

/** `veridian login` de ce compte, validé dans SON navigateur : rend de quoi lancer la CLI connectée. */
export async function connecter(browser: Browser, c: Compte): Promise<{ veridian: (args: string[]) => Promise<Sortie>; jeton: string }> {
  const home = mkdtempSync(join(tmpdir(), 'veridian-cli-'));
  const r = await fetch(`${HUB_URL}/cli/veridian.mjs`, { signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new NonAbouti(`/cli/veridian.mjs : HTTP ${r.status}`);
  const cli = join(home, 'veridian.mjs');
  writeFileSync(cli, await r.text(), { mode: 0o755 });
  let code: string | null = null;
  let adresse: string | null = null;
  const login = lancer(cli, home, ['login'], (l) => {
    code = code ?? l.match(/Code\s*:\s*([A-Z0-9]{4}-[A-Z0-9]{4})/)?.[1] ?? null;
    adresse = adresse ?? l.match(/Ou directement\s*:\s*(\S+)/)?.[1] ?? null;
  });
  for (let i = 0; i < 60 && !(code && adresse); i++) await new Promise((ok) => setTimeout(ok, 500));
  if (!code || !adresse) throw new Error('la CLI n\'a affiché ni code ni adresse');
  const ctx = await contexteDe(browser, c);
  try {
    const page = await ctx.newPage();
    await page.goto(adresse, { waitUntil: 'domcontentloaded' });
    await expect(page.getByText(code)).toBeVisible({ timeout: 30_000 });
    await page.locator('button[name="decision"][value="autoriser"]').click();
    await page.waitForLoadState('domcontentloaded');
  } finally {
    await ctx.close().catch(() => undefined);
  }
  const l = await login;
  expect(l.code, `veridian login : ${l.texte.slice(-200)}`).toBe(0);
  const jeton = (JSON.parse(readFileSync(join(home, '.config', 'veridian', 'credentials.json'), 'utf8')) as { access_token: string }).access_token;
  return { veridian: (args) => lancer(cli, home, args), jeton };
}
