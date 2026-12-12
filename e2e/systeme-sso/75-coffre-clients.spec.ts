/**
 * Coffre clients (VER-284), en prod, sur le Worker servi : une organisation pose et relit un secret par son compte de service ;
 * une AUTRE organisation n'y accède jamais (ni par l'échange du Hub, ni au Worker avec son propre jeton).
 *   1. O1 (propriétaire de T1) crée au Hub un compte de service de son organisation, portées coffre:lecture et coffre:ecriture ;
 *   2. client_credentials → mcps_ → échange RFC 8693, audience `coffre`, veridian_org = T1 → JWT de 5 min au plus ;
 *   3. POST /secrets au Worker, puis GET /secrets/valeur : la valeur relue est la même ;
 *   4. O2 (organisation T2) : l'échange vers T1 est refusé par le Hub ; avec son jeton de T2, le nom de T1 est introuvable ;
 *   5. ménage : secret supprimé, comptes de service révoqués (le ménage de la batterie retire les comptes).
 * Épreuve : `SSO_SABOTAGE=coffre-75` relit la valeur de T1 avec le jeton de T2 en se faisant passer pour T1 dans la REQUÊTE :
 * le Worker prend l'organisation dans le jeton, jamais dans la requête, la lecture doit rester refusée (le cas échoue s'il la sert).
 */
import { randomBytes } from 'node:crypto';

import type { Browser } from '@playwright/test';

import { HUB_URL } from './lib/cibles';
import { cas, NonAbouti } from './lib/etat';
import { lookup } from './lib/hub-admin';
import { contexteDe } from './lib/monde';
import { creerCompteProuve, type Compte } from './lib/parcours';

const WORKER = process.env.COFFRE_WORKER_URL || 'https://coffre-clients.brunon5robert.workers.dev';
const sabotage = process.env.SSO_SABOTAGE ?? '';

async function jetonToken(champs: Record<string, string>): Promise<{ statut: number; j: Record<string, string> }> {
  const r = await fetch(`${HUB_URL}/api/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(champs), signal: AbortSignal.timeout(20_000) });
  return { statut: r.status, j: (await r.json().catch(() => ({}))) as Record<string, string> };
}

/** Compte de service de l'organisation du compte, créé par sa propre session (route web du propriétaire). */
async function compteServiceOrg(browser: Browser, C: Compte, tenant: string) {
  const ctx = await contexteDe(browser, C);
  try {
    const page = await ctx.newPage();
    await page.goto(`${HUB_URL}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    const r = await page.evaluate(
      async ({ tenant }) => {
        const x = await fetch('/api/organisations/comptes-service', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tenant_id: tenant, nom: 'épreuve 75 coffre', scopes: ['coffre:lecture', 'coffre:ecriture'] }) });
        return { statut: x.status, j: await x.json().catch(() => ({})) };
      },
      { tenant },
    );
    if (r.statut !== 201) throw new NonAbouti(`compte de service non créé (HTTP ${r.statut} ${JSON.stringify(r.j).slice(0, 120)})`);
    return r.j as { id: string; client_id: string; client_secret: string };
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

async function jetonCoffre(compte: { client_id: string; client_secret: string }, org: string) {
  const svc = await jetonToken({ grant_type: 'client_credentials', client_id: compte.client_id, client_secret: compte.client_secret });
  if (svc.statut !== 200) throw new NonAbouti(`client_credentials refusé (HTTP ${svc.statut} ${svc.j.error ?? ''})`);
  return jetonToken({ grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange', subject_token: svc.j.access_token, subject_token_type: 'urn:ietf:params:oauth:token-type:access_token', audience: 'coffre', veridian_org: org, scope: 'coffre:lecture coffre:ecriture' });
}

const appelWorker = async (jeton: string, methode: string, chemin: string, corps?: unknown) => {
  const r = await fetch(`${WORKER}${chemin}`, { method: methode, headers: { authorization: `Bearer ${jeton}`, ...(corps ? { 'content-type': 'application/json' } : {}) }, ...(corps ? { body: JSON.stringify(corps) } : {}), signal: AbortSignal.timeout(20_000) });
  return { statut: r.status, j: (await r.json().catch(() => ({}))) as Record<string, unknown> };
};

cas(null, 'coffre clients : une organisation pose et relit son secret ; une autre organisation n\'y accède jamais', async ({ browser }) => {
  const O1 = await creerCompteProuve(browser, 'cof1');
  const O2 = await creerCompteProuve(browser, 'cof2');
  const T1 = ((await lookup(O1.email)).json?.tenants?.[0] as { id: string } | undefined)?.id;
  const T2 = ((await lookup(O2.email)).json?.tenants?.[0] as { id: string } | undefined)?.id;
  if (!T1 || !T2 || T1 === T2) throw new NonAbouti('deux organisations distinctes introuvables');
  const s1 = await compteServiceOrg(browser, O1, T1);
  const s2 = await compteServiceOrg(browser, O2, T2);
  const e1 = await jetonCoffre(s1, T1);
  if (e1.statut !== 200) throw new Error(`échange vers le coffre de SA propre organisation refusé (HTTP ${e1.statut} ${e1.j.error ?? ''})`);
  const nom = `epreuve-75-${Date.now()}`;
  const valeur = randomBytes(24).toString('base64url');
  const pose = await appelWorker(e1.j.access_token, 'POST', '/secrets', { nom, genre: 'epreuve', valeur });
  if (pose.statut !== 201 && pose.statut !== 200) throw new Error(`pose refusée par le Worker (HTTP ${pose.statut} ${JSON.stringify(pose.j).slice(0, 120)})`);
  const id = String(pose.j.id ?? '');
  try {
    const lu = await appelWorker(e1.j.access_token, 'GET', `/secrets/valeur?nom=${encodeURIComponent(nom)}`);
    if (lu.statut !== 200 || lu.j.valeur !== valeur) throw new Error(`relecture de sa propre organisation fausse (HTTP ${lu.statut})`);
    // L'autre organisation : refus à l'échange, puis introuvable avec son propre jeton.
    const croise = await jetonCoffre(s2, T1);
    if (croise.statut === 200) throw new Error('le Hub a donné à T2 un jeton pour le coffre de T1');
    const e2 = await jetonCoffre(s2, T2);
    if (e2.statut !== 200) throw new NonAbouti(`échange de T2 vers son propre coffre refusé (HTTP ${e2.statut})`);
    const chemin = `/secrets/valeur?nom=${encodeURIComponent(nom)}${sabotage === 'coffre-75' ? `&veridian_org=${T1}&org=${T1}` : ''}`;
    const autre = await appelWorker(sabotage === 'coffre-75' ? e1.j.access_token : e2.j.access_token, 'GET', chemin);
    if (autre.statut === 200 || autre.j.valeur === valeur) throw new Error(`le secret de T1 est lisible depuis T2 (HTTP ${autre.statut})`);
    return `T1 : posé et relu au Worker ; T2 : échange vers T1 refusé (HTTP ${croise.statut} ${croise.j.error ?? ''}), lecture avec son jeton → HTTP ${autre.statut} ${String(autre.j.erreur ?? '')}`;
  } finally {
    if (id) await appelWorker(e1.j.access_token, 'DELETE', `/secrets/${id}`).catch(() => undefined);
  }
}, { timeout: 300_000 });
