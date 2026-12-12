/**
 * CLI `veridian` (VER-282, docs/CONTRAT-CLI.md), mesurée en prod de bout en bout : un vrai terminal et un vrai navigateur.
 * Compte d'essai neuf (jetable, retiré par le ménage de la batterie) :
 * 1. `veridian login` (le fichier SERVI par le Hub, /cli/veridian.mjs) affiche une adresse et un code ; la personne, connectée au
 *    Hub dans le navigateur, ouvre /oauth/device, voit le code, autorise ; la CLI reçoit son jeton et écrit son cache en mode 600 ;
 * 2. `veridian whoami` rend l'adresse du compte ;
 * 3. `veridian jeton <app>` rend un JWT ES256 vérifié sur le JWKS PUBLIC du Hub : iss, aud = l'app, veridian_sujet = personne ;
 * 4. `veridian logout` révoque au Hub : le jeton gardé à part ne passe plus (userinfo 401) et le cache est effacé.
 * Captures : `.run/captures/67-*.png` et la sortie du terminal dans `.run/captures/67-terminal.txt`.
 * Épreuve : `SSO_SABOTAGE=cli-refuse` clique « Refuser » au lieu d'« Autoriser » : la connexion doit échouer, donc le cas aussi.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect } from '@playwright/test';
import { createRemoteJWKSet, jwtVerify } from 'jose';

import { HUB_URL } from './lib/cibles';
import { cas, NonAbouti } from './lib/etat';
import { contexteDe } from './lib/monde';
import { creerCompteProuve } from './lib/parcours';
import { RUN_DIR } from './lib/versions';

const CAPTURES = join(RUN_DIR, 'captures');
const APPS = ['notifuse', 'crm', 'prospection', 'analytics', 'academy', 'builder'];

/** La CLI telle que servie par le Hub, jamais le fichier du dépôt : on prouve ce qu'un client télécharge. */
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
    const borne = setTimeout(() => p.kill('SIGTERM'), 180_000);
    p.on('exit', (code) => {
      clearTimeout(borne);
      ok({ code, texte });
    });
  });
}

cas(null, 'CLI veridian : login par code (device flow), whoami, jeton d\'app vérifié sur le JWKS, logout qui révoque', async ({ browser }) => {
  mkdirSync(CAPTURES, { recursive: true });
  const journal: string[] = [];
  const E = await creerCompteProuve(browser, 'cli');
  const ctx = await contexteDe(browser, E);
  const home = mkdtempSync(join(tmpdir(), 'veridian-cli-'));
  const cli = await cliServie(home);
  try {
    // 1. login : la CLI attend ; le navigateur, connecté au Hub, valide le code affiché.
    let code: string | null = null;
    let adresse: string | null = null;
    const login = lancer(cli, home, ['login'], (l) => {
      const c = l.match(/Code\s*:\s*([A-Z0-9]{4}-[A-Z0-9]{4})/);
      if (c) code = c[1];
      const a = l.match(/Ou directement\s*:\s*(\S+)/);
      if (a) adresse = a[1];
    });
    for (let i = 0; i < 60 && !(code && adresse); i++) await new Promise((r) => setTimeout(r, 500));
    if (!code || !adresse) throw new Error('la CLI n\'a affiché ni code ni adresse');
    expect(adresse, 'adresse de validation sur le Hub').toContain(`${HUB_URL}/oauth/device`);

    const page = await ctx.newPage();
    await page.goto(adresse, { waitUntil: 'domcontentloaded' });
    await expect(page.getByText(code), 'le code affiché par la CLI est celui de la page').toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: join(CAPTURES, '67-validation.png'), fullPage: true });
    const choix = process.env.SSO_SABOTAGE === 'cli-refuse' ? 'refuser' : 'autoriser';
    await page.locator(`button[name="decision"][value="${choix}"]`).click();
    await page.waitForLoadState('domcontentloaded');
    await page.screenshot({ path: join(CAPTURES, '67-valide.png'), fullPage: true });

    const l = await login;
    journal.push('$ veridian login', l.texte.replace(/mcp[a-z]_[A-Za-z0-9_-]+/g, '[jeton]'));
    expect(l.code, `veridian login : ${l.texte.slice(-200)}`).toBe(0);
    const cache = join(home, '.config', 'veridian', 'credentials.json');
    expect(existsSync(cache), 'cache écrit').toBe(true);
    expect(statSync(cache).mode & 0o777, 'cache en mode 600').toBe(0o600);
    const enCache = JSON.parse(readFileSync(cache, 'utf8')) as { access_token: string };

    // 2. whoami
    const w = await lancer(cli, home, ['whoami']);
    journal.push('$ veridian whoami', w.texte);
    expect(w.code).toBe(0);
    expect(w.texte).toContain(E.email);

    // 3. jeton d'app : la première app que ce compte ouvre, vérifiée sur le JWKS public.
    let jwt: string | null = null;
    let app: string | null = null;
    for (const a of APPS) {
      const j = await lancer(cli, home, ['jeton', a]);
      if (j.code === 0 && /^ey[\w-]+\.[\w-]+\.[\w-]+\s*$/.test(j.texte.trim())) {
        jwt = j.texte.trim();
        app = a;
        journal.push(`$ veridian jeton ${a}`, '[JWT de ' + jwt.length + ' caractères]');
        break;
      }
      journal.push(`$ veridian jeton ${a}`, j.texte.trim().slice(0, 160));
    }
    if (!jwt || !app) throw new NonAbouti('aucune app ouverte à ce compte d\'essai : aucun jeton d\'app mesurable');
    const { payload, protectedHeader } = await jwtVerify(jwt, createRemoteJWKSet(new URL(`${HUB_URL}/.well-known/jwks.json`)), { issuer: HUB_URL, audience: app });
    expect(protectedHeader.alg).toBe('ES256');
    expect(payload.veridian_sujet).toBe('personne');
    expect(payload.email).toBe(E.email);
    journal.push(`JWT vérifié : alg ${protectedHeader.alg}, iss ${payload.iss}, aud ${payload.aud}, veridian_sujet ${payload.veridian_sujet}, scope ${payload.scope}`);

    // 4. logout : révoqué au Hub, cache effacé.
    const o = await lancer(cli, home, ['logout']);
    journal.push('$ veridian logout', o.texte);
    expect(o.code).toBe(0);
    expect(existsSync(cache), 'cache effacé').toBe(false);
    const apres = await fetch(`${HUB_URL}/api/oauth/userinfo`, { headers: { authorization: `Bearer ${enCache.access_token}` } });
    journal.push(`userinfo avec l'ancien jeton après logout : HTTP ${apres.status}`);
    expect(apres.status, 'le jeton révoqué ne passe plus').toBe(401);
  } finally {
    writeFileSync(join(CAPTURES, '67-terminal.txt'), journal.join('\n') + '\n');
    await ctx.close().catch(() => {});
  }
});
