/**
 * Compte de service d'une organisation SUPPRIMÉE (13/12, faille mesurée par Analytics) : il survivait à `hub delete-tenant`, l'échange émettait
 * encore un JWT dont `veridian_org` était le tenant supprimé, et la liste de l'organisation ne le montrait plus.
 * Organisation de batterie marquée (jamais un client) :
 * 1. compte de service créé pour elle (administration, organisation de batterie seulement), jeton `mcps_`, échange vers Notifuse : un JWT ;
 * 2. `delete-tenant` de son propriétaire ;
 * 3. le même `mcps_` n'échange plus rien, un nouveau client_credentials est refusé, et le compte apparaît RÉVOQUÉ parmi les orphelins.
 * Épreuve : `SSO_SABOTAGE=sans-suppression` saute la suppression : le cas doit échouer (le jeton sort encore).
 */
import { expect } from '@playwright/test';

import { HUB_URL } from './lib/cibles';
import { cas, NonAbouti } from './lib/etat';
import { admin, adminOk, lookup, marquerTest, supprimerTenantHub } from './lib/hub-admin';
import { creerCompteProuve } from './lib/parcours';

const ECHANGE = 'urn:ietf:params:oauth:grant-type:token-exchange';
const ACCES = 'urn:ietf:params:oauth:token-type:access_token';

async function jeton(champs: Record<string, string>): Promise<{ status: number; json: Record<string, unknown> }> {
  const r = await fetch(`${HUB_URL}/api/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'veridian-batterie/1.0' }, body: new URLSearchParams(champs) });
  return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
}

cas(null, 'compte de service d\'une organisation supprimée : plus aucun jeton, révoqué, visible parmi les orphelins', async ({ browser }) => {
  if (/staging/.test(HUB_URL)) throw new NonAbouti('épreuve de prod (registre des apps de prod)');
  const P = await creerCompteProuve(browser, 'svcmort');
  const T = (await lookup(P.email)).json?.tenants?.[0] as { id: string } | undefined;
  if (!T) throw new NonAbouti('compte de test sans organisation');
  await marquerTest(T.id);
  const compte = await adminOk<{ id: string; client_id: string; client_secret: string }>('POST', 'comptes-service', { nom: 'batterie 78', scopes: ['apps:lecture:notifuse'], tenant_id: T.id });
  const cc = { grant_type: 'client_credentials', client_id: compte.client_id, client_secret: compte.client_secret };

  const mcps = await jeton(cc);
  expect(mcps.status, `client_credentials vivant : ${JSON.stringify(mcps.json).slice(0, 160)}`).toBe(200);
  const sujet = String(mcps.json.access_token);
  const avant = await jeton({ grant_type: ECHANGE, subject_token: sujet, subject_token_type: ACCES, audience: 'notifuse' });
  expect(avant.status, `échange avant suppression : ${JSON.stringify(avant.json).slice(0, 160)}`).toBe(200);

  if (process.env.SSO_SABOTAGE !== 'sans-suppression') {
    const sup = await supprimerTenantHub(P.email);
    expect(sup.status, 'delete-tenant').toBe(200);
  }

  const apres = await jeton({ grant_type: ECHANGE, subject_token: sujet, subject_token_type: ACCES, audience: 'notifuse' });
  const neuf = await jeton(cc);
  const liste = await admin<{ orphelins?: { id: string; revoque_le: string | null }[] }>('GET', 'comptes-service?orphelins=1');
  const orphelin = liste.json?.orphelins?.find((o) => o.id === compte.id);
  expect(
    [apres.status === 200, neuf.status === 200, Boolean(orphelin), Boolean(orphelin?.revoque_le)],
    `après suppression : échange ${apres.status} ${JSON.stringify(apres.json).slice(0, 120)} ; client_credentials ${neuf.status} ; orphelin ${JSON.stringify(orphelin ?? null)}`,
  ).toEqual([false, false, true, true]);
  return `jeton avant la suppression ; après : échange ${apres.status}, client_credentials ${neuf.status}, compte révoqué et listé parmi les orphelins`;
}, { timeout: 300_000 });
