/**
 * Jetons d'app d'un MEMBRE (13/12, bug bloquant : « application non ouverte à ce compte dans ses organisations » pour tout le monde sur
 * Notifuse et Prospection, et pour le CRM par son audience `crm`). Robert, 13/12 : « scopé par user avec leur droit comme l'API ».
 *
 * Organisation de test (jamais un client) qui porte Notifuse, Prospection et le CRM ; M y est MEMBRE (ni propriétaire, ni espace à lui).
 * 1. M se connecte par la vraie CLI servie par le Hub (`veridian login`, device flow validé dans le navigateur) ;
 * 2. `veridian jeton notifuse|prospection|crm` rend pour CHACUNE un JWT vérifié sur le JWKS public : sub = M, aud = l'app, sujet = personne ;
 * 3. X, compte prouvé HORS de l'organisation, connecté de même : les trois sont refusées (« non ouverte »).
 * 4. Le vrai `notifuse-admin` (CLI Python, son échange RFC 8693 et son agent HTTP) lit les gabarits de l'espace Notifuse de l'organisation
 *    au nom de M (13/12 : Cloudflare refusait « Python-urllib » avant le Hub) ; au nom de X, refusé. Bastion seulement (CLI et compte
 *    de service de l'opérateur y sont installés).
 * 5. Organisation visée (`X-Veridian-Org`, CONTRAT-CLI §7.3) : `veridian jeton notifuse --org <son organisation>` porte `veridian_org` ;
 *    `--org` sur une organisation réelle dont M n'est pas membre (97bca36b) : refusé par le Hub.
 * Épreuve : `SSO_SABOTAGE=sans-adhesion` ne rattache pas M à l'organisation : ses jetons doivent être refusés, donc le cas échouer.
 * Les comptes et l'organisation sont retirés par le ménage de la batterie.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, type Browser } from '@playwright/test';
import { createRemoteJWKSet, jwtVerify } from 'jose';

import { HUB_URL } from './lib/cibles';
import { cas, NonAbouti } from './lib/etat';
import { adminOk, lookup, marquerTest } from './lib/hub-admin';
import { contexteDe } from './lib/monde';
import { creerCompteProuve, type Compte } from './lib/parcours';

const APPS = ['notifuse', 'prospection', 'crm'] as const;
type Sortie = { code: number | null; texte: string };

function lancer(cli: string, home: string, args: string[], surLigne?: (l: string) => void): Promise<Sortie> {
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
async function connecter(browser: Browser, c: Compte): Promise<{ veridian: (args: string[]) => Promise<Sortie>; jeton: string }> {
  const home = mkdtempSync(join(tmpdir(), 'veridian-77-'));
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

/** Le vrai `notifuse-admin` du bastion, au nom de la personne dont le jeton du Hub est donné (jamais affiché). */
function notifuseAdmin(jeton: string, args: string[]): Promise<Sortie> {
  return new Promise((ok) => {
    const p = spawn('notifuse-admin', args, { env: { ...process.env, VERIDIAN_HUB_TOKEN: jeton, VERIDIAN_HUB_URL: HUB_URL, VERIDIAN_JETON: '' } });
    let texte = '';
    p.stdout.on('data', (d: Buffer) => (texte += d.toString()));
    p.stderr.on('data', (d: Buffer) => (texte += d.toString()));
    const borne = setTimeout(() => p.kill('SIGTERM'), 180_000);
    p.on('error', () => { clearTimeout(borne); ok({ code: null, texte: 'notifuse-admin introuvable sur cette machine' }); });
    p.on('exit', (code) => { clearTimeout(borne); ok({ code, texte }); });
  });
}

cas(null, 'jetons d\'app d\'un membre : Notifuse, Prospection et CRM de son organisation à SON nom ; hors de l\'organisation, refusés', async ({ browser }) => {
  if (/staging/.test(HUB_URL)) throw new NonAbouti('épreuve de prod (registre des apps de prod)');
  const P = await creerCompteProuve(browser, 'appsprop');
  const M = await creerCompteProuve(browser, 'appsmem', undefined, true);
  const X = await creerCompteProuve(browser, 'appsdehors', undefined, true);
  const T = (await lookup(P.email)).json?.tenants?.[0] as { id: string; notifuseWorkspaceSlug?: string | null } | undefined;
  if (!T) throw new NonAbouti('compte de test sans organisation');
  await marquerTest(T.id);
  await adminOk('PUT', `organisations/${T.id}`, { type: 'organisation', nom_affiche: 'TEST JETONS APPS', modules: ['notifuse', 'prospection', 'crm'] });
  if (process.env.SSO_SABOTAGE !== 'sans-adhesion') await adminOk('POST', `tenants/${T.id}/members`, { hub_user_id: M.hubUserId });

  const jwks = createRemoteJWKSet(new URL(`${HUB_URL}/.well-known/jwks.json`));
  const { veridian: cliM, jeton: jetonM } = await connecter(browser, M);
  const vus: string[] = [];
  for (const app of APPS) {
    const j = await cliM(['jeton', app]);
    const jwt = j.texte.trim();
    expect([app, j.code, /^ey[\w-]+\.[\w-]+\.[\w-]+$/.test(jwt)], `membre, jeton ${app} : ${jwt.slice(0, 160)}`).toEqual([app, 0, true]);
    const { payload } = await jwtVerify(jwt, jwks, { issuer: HUB_URL, audience: app });
    expect([payload.sub, payload.veridian_sujet, payload.email], `jeton ${app} au nom du membre`).toEqual([M.hubUserId, 'personne', M.email]);
    vus.push(`${app} ✓`);
  }

  // 5. Organisation visée.
  const vise = await cliM(['jeton', 'notifuse', '--org', T.id]);
  expect(vise.code, `jeton --org <son organisation> : ${vise.texte.slice(0, 200)}`).toBe(0);
  const jetonVise = vise.texte.split('\n').find((l) => /^ey[\w-]+\.[\w-]+\.[\w-]+$/.test(l.trim()))?.trim() ?? '';
  const { payload: pv } = await jwtVerify(jetonVise, jwks, { issuer: HUB_URL, audience: 'notifuse' });
  expect([pv.sub, pv.veridian_org], 'organisation signée dans le jeton').toEqual([M.hubUserId, T.id]);
  // Préfixe court de 8 caractères (13/12 : « 97bca36b » sortait en code 2) : résolu parmi ses organisations, la même signée.
  const court = await cliM(['jeton', 'notifuse', '--org', T.id.slice(0, 8)]);
  const jetonCourt = court.texte.split('\n').find((l) => /^ey[\w-]+\.[\w-]+\.[\w-]+$/.test(l.trim()))?.trim() ?? '';
  expect(court.code, `jeton --org <préfixe> : ${court.texte.slice(0, 200)}`).toBe(0);
  expect((await jwtVerify(jetonCourt, jwks, { issuer: HUB_URL, audience: 'notifuse' })).payload.veridian_org, 'préfixe résolu en id complet').toBe(T.id);
  const etrangere = await cliM(['jeton', 'notifuse', '--org', '97bca36b-7881-47ae-83e4-d3e47c4ecebf']);
  expect([etrangere.code === 0, /organisation non ouverte/.test(etrangere.texte)], `--org sur une organisation dont M n'est pas membre : ${etrangere.texte.slice(0, 200)}`).toEqual([false, true]);

  const { veridian: cliX, jeton: jetonX } = await connecter(browser, X);
  for (const app of APPS) {
    const j = await cliX(['jeton', app]);
    expect([app, j.code === 0, /non ouverte/.test(j.texte)], `hors de l'organisation, jeton ${app} : ${j.texte.trim().slice(0, 160)}`).toEqual([app, false, true]);
  }
  // 4. Le vrai notifuse-admin (Python) sur l'espace Notifuse de l'organisation.
  const slug = T.notifuseWorkspaceSlug;
  if (!slug) throw new NonAbouti('l\'organisation de test n\'a pas d\'espace Notifuse noté : notifuse-admin non mesurable');
  const lu = await notifuseAdmin(jetonM, ['templates:list', slug]);
  if (lu.code === null) throw new NonAbouti(lu.texte);
  expect([lu.code, /Cloudflare|1010|refusé/.test(lu.texte)], `notifuse-admin templates:list au nom du membre : ${lu.texte.slice(0, 300)}`).toEqual([0, false]);
  const dehors = await notifuseAdmin(jetonX, ['templates:list', slug]);
  expect(dehors.code, `notifuse-admin au nom d'une personne hors de l'organisation : ${dehors.texte.slice(0, 200)}`).not.toBe(0);
  return `membre : ${vus.join(', ')} (sub = membre, aud = app, vérifiés sur le JWKS) ; hors de l'organisation : 3 refus « non ouverte » ; notifuse-admin (Python) : gabarits lus au nom du membre, refusé hors de l'organisation (code ${dehors.code}) ; --org : sa propre organisation signée (id complet et préfixe de 8), une organisation étrangère refusée`;
}, { timeout: 600_000 });
