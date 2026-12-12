/**
 * Bascule des cookies de flux hors de `VAULT_ENC_KEY` (docs/COFFRE.md, FLUX_COOKIE_KEY) : un parcours SSO d'organisation COMMENCÉ avant
 * la bascule doit ABOUTIR après. Organisation de test, fournisseur OIDC jetable, jamais un client.
 *
 * Deux temps, pilotés par `SSO_COOKIE_ETAPE` (la bascule est un geste d'exploitation entre les deux) :
 * - `avant` : un membre relié clique « Relier mon compte ». Le navigateur part vers le fournisseur, qui ne répond pas (requête
 *   interceptée). L'adresse de l'autorisation, l'état du navigateur (cookie de flux scellé) et le fournisseur (clés, secret, port)
 *   sont rangés dans `.run/cookie-flux.json`.
 * - `apres` : après la bascule, le même fournisseur reprend (mêmes clés, même port), le navigateur reprend le cookie et suit
 *   l'adresse. Le parcours doit aboutir : `?federation=reliee`, session fédérée au membre.
 * Sans la variable : NON ABOUTI avec la consigne. Épreuve : `SSO_SABOTAGE=cookie-perdu` efface le cookie avant `apres` (doit échouer).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, type BrowserContext } from '@playwright/test';

import { HUB_URL } from './lib/cibles';
import { cas, NonAbouti } from './lib/etat';
import { admin, adminOk, lookup, marquerTest } from './lib/hub-admin';
import { ouvrirIdp, type Persistance } from './lib/idp-jetable';
import { creerCompteProuve, noter, oublierCompte, type Compte } from './lib/parcours';
import { RUN_DIR } from './lib/versions';

const FICHIER = join(RUN_DIR, 'cookie-flux.json');
const COOKIE = 'veridian-federation';
const SUJET = 'sub-cookie-flux';

/** `proprio` et `membre` : les deux comptes de test, retirés du teardown à la fin d'`avant` et repris par `apres`. */
type Reprise = { adresse: string; etat: unknown; idp: Persistance & { hote: string }; tenant: string; proprio: string; membre: string; prefixe: string };

cas(null, 'cookie de flux : un parcours d\'organisation commencé avant la bascule aboutit après', async ({ browser }) => {
  if (/staging/.test(HUB_URL)) throw new NonAbouti('épreuve de prod (organisations réglées)');
  const etape = process.env.SSO_COOKIE_ETAPE ?? '';
  if (etape !== 'avant' && etape !== 'apres') throw new NonAbouti('SSO_COOKIE_ETAPE absente : lancer avec =avant, puis la bascule (docs/COFFRE.md), puis =apres');
  const ip = execFileSync('tailscale', ['ip', '-4'], { encoding: 'utf8' }).trim().split('\n')[0];

  if (etape === 'avant') {
    if (existsSync(FICHIER)) throw new NonAbouti('un parcours est déjà en attente : terminer d\'abord avec SSO_COOKIE_ETAPE=apres');
    const P: Compte = await creerCompteProuve(browser, 'fluxprop');
    const M: Compte = await creerCompteProuve(browser, 'fluxmem', undefined, true);
    const T = (await lookup(P.email)).json?.tenants?.[0] as { id: string; slug: string } | undefined;
    if (!T) throw new NonAbouti('compte de test sans organisation');
    await marquerTest(T.id);
    await adminOk('PUT', `organisations/${T.id}`, { type: 'organisation', nom_affiche: 'TEST COOKIE FLUX', modules: ['prospection'] });
    await adminOk('POST', `tenants/${T.id}/members`, { hub_user_id: M.hubUserId });
    const idp = await ouvrirIdp(ip, 'RS256');
    idp.dire({ sub: SUJET });
    let adresse: string | null = null;
    try {
      const pose = await admin<{ error?: string }>('PUT', `organisations/${T.id}/idp`, { issuer: idp.issuer, client_id: idp.client.id, client_secret: idp.client.secret, domaines: [] });
      expect(pose.status, JSON.stringify(pose.json).slice(0, 200)).toBe(200);
      const ctx = await browser.newContext({ storageState: M.etat as never });
      ctx.setDefaultTimeout(45_000);
      const page = await ctx.newPage();
      // Le fournisseur ne répond pas : la requête vers lui est notée, puis coupée. Le cookie de flux, lui, est déjà posé.
      await page.route(`${idp.issuer}/**`, (route) => { adresse = route.request().url(); return route.abort(); });
      await page.goto(`${HUB_URL}/dashboard/settings`, { waitUntil: 'networkidle' });
      await page.getByRole('button', { name: /^Relier mon compte/ }).click({ timeout: 20_000 });
      await expect.poll(() => adresse, { timeout: 30_000 }).not.toBeNull();
      const etatNavigateur = await ctx.storageState();
      const cookie = etatNavigateur.cookies.find((c) => c.name === COOKIE);
      if (!cookie) throw new NonAbouti('cookie de flux absent après le départ : le parcours ne l\'a pas posé');
      const prefixe = cookie.value.split('.')[0];
      const reprise: Reprise = { adresse: adresse!, etat: etatNavigateur, idp: { ...idp.persistance(), hote: ip }, tenant: T.id, proprio: P.email, membre: M.email, prefixe };
      writeFileSync(FICHIER, JSON.stringify(reprise), { mode: 0o600 });
      // Les deux comptes sont repris par `apres` : le teardown de cette étape ne les retire pas.
      oublierCompte(P.email);
      oublierCompte(M.email);
      await ctx.close();
      return `parcours démarré, cookie de flux scellé en « ${prefixe}. » (v1 = ancienne clé, f1 = clé dédiée) ; à reprendre après la bascule avec SSO_COOKIE_ETAPE=apres. Les 2 comptes de test restants (P, M) sont attendus : ils sont repris par apres (mesurerRestes les verra)`;
    } finally {
      await idp.fermer();
    }
  }

  // ── apres ──
  if (!existsSync(FICHIER)) throw new NonAbouti('aucun parcours commencé : lancer SSO_COOKIE_ETAPE=avant avant la bascule');
  const reprise = JSON.parse(readFileSync(FICHIER, 'utf8')) as Reprise;
  // Le teardown d'`apres` retire les deux comptes, même si ce qui suit échoue.
  noter(reprise.proprio);
  noter(reprise.membre);
  const T = { id: reprise.tenant };
  // Le Hub joint le fournisseur jetable par l'IP Tailscale de la machine : le cas se joue sur le bastion, comme 39 et 41.
  // `lourd` peut changer de nœud entre les deux étapes ; une IP différente rend le fournisseur injoignable.
  if (ip !== reprise.idp.hote) throw new NonAbouti(`IP Tailscale changée (${reprise.idp.hote} à l'étape avant, ${ip} ici) : rejouer apres sur le même hôte que avant (le bastion, pas un nœud lourd)`);
  let idp: Awaited<ReturnType<typeof ouvrirIdp>>;
  try {
    idp = await ouvrirIdp(reprise.idp.hote, 'RS256', reprise.idp);
  } catch {
    throw new NonAbouti(`le fournisseur jetable ne reprend pas sur ${reprise.idp.hote}:${reprise.idp.port} (port occupé ?)`);
  }
  idp.dire({ sub: SUJET });
  const ouverts: BrowserContext[] = [];
  try {
    const etat = JSON.parse(JSON.stringify(reprise.etat)) as { cookies: Array<{ name: string; value: string }> };
    if (process.env.SSO_SABOTAGE === 'cookie-perdu') etat.cookies = etat.cookies.filter((c) => c.name !== COOKIE);
    const ctx = await browser.newContext({ storageState: etat as never });
    ouverts.push(ctx);
    ctx.setDefaultTimeout(45_000);
    const page = await ctx.newPage();
    await page.goto(reprise.adresse, { waitUntil: 'networkidle' }).catch(() => undefined);
    await page.waitForURL((u) => u.origin === new URL(HUB_URL).origin && /federation/.test(`${u.pathname}${u.search}`)).catch(() => undefined);
    const arrivee = new URL(page.url());
    expect(arrivee.search, (await page.locator('body').innerText()).slice(0, 300)).toContain('federation=reliee');
    const session = ((await (await ctx.request.get(`${HUB_URL}/api/auth/session`)).json().catch(() => null)) as { user?: { email?: string; federe?: boolean } } | null)?.user ?? null;
    // Relier garde la session ordinaire du membre : `federe` ne vient qu'en ENTRANT par le fournisseur (cas 41). Mesuré le 12/12.
    expect(session?.email?.toLowerCase(), 'la session reste celle du membre qui a relié').toBe(reprise.membre.toLowerCase());
    rmSync(FICHIER, { force: true });
    return `parcours commencé avant la bascule (cookie « ${reprise.prefixe}. ») abouti après : federation=reliee, session du membre ; vérifier zéro [cookie-flux][ancienne-cle] sur la durée de vie du cookie (docs/COFFRE.md)`;
  } finally {
    await admin('DELETE', `organisations/${T.id}/idp`).catch(() => undefined);
    await idp.fermer();
    for (const c of ouverts) await c.close().catch(() => undefined);
  }
}, { timeout: 900_000 });
