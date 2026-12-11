/**
 * Données personnelles (parente, 30/11) : la liaison Analytics vers CRM ne relaie que les visites des sites de l'organisation elle-même.
 * Un lot signé comme Analytics le fait, sur une organisation de test dont le seul site propre est « veridian.site » :
 *   - une visite d'un site client (« tramtech.fr ») est refusée, raison « site_client » ;
 *   - une visite sans site est refusée, raison « site_absent » ;
 *   - une visite d'un sous-domaine du site propre passe (relayée au CRM).
 * Épreuve : `SSO_SABOTAGE=sites-propres-ouverts` déclare aussi le site client comme propre : le cas doit échouer.
 */
import { createHmac, randomBytes, randomUUID } from 'node:crypto';

import { expect } from '@playwright/test';

import { HUB_URL } from './lib/cibles';
import { cas, NonAbouti } from './lib/etat';
import { activerTwentyAuHub, adminOk, lookup, marquerTest, secretDe } from './lib/hub-admin';
import { creerCompteProuve, noterEspaceTwenty } from './lib/parcours';

cas(null, 'visites : seuls les sites propres de l\'organisation passent vers le CRM, un site client est refusé et nommé', async ({ browser }) => {
  const C = await creerCompteProuve(browser, 'sitespropres');
  await activerTwentyAuHub(C.email);
  const T = (await lookup(C.email)).json?.tenants?.[0]?.id as string | undefined;
  if (!T) throw new NonAbouti('compte de test sans organisation');
  noterEspaceTwenty(C.email, T);
  await marquerTest(T);
  const propres = process.env.SSO_SABOTAGE === 'sites-propres-ouverts' ? ['veridian.site', 'tramtech.fr'] : ['veridian.site'];
  expect((await adminOk<{ domaines: string[] }>('POST', `tenants/${T}/sites-propres`, { domaines: propres })).domaines, 'sites propres posés').toEqual([...propres].sort());

  const maintenant = Date.now();
  const visite = (site?: string) => ({
    session_id: `e2e-${randomBytes(8).toString('hex')}`,
    contact_email: `inconnu-${randomBytes(4).toString('hex')}@example.com`,
    debut: new Date(maintenant - 120_000).toISOString(),
    fin: new Date(maintenant - 60_000).toISOString(),
    duree_s: 60,
    pages_vues: 2,
    chemins: ['/', '/tarifs'],
    ...(site !== undefined ? { site } : {}),
  });
  const corps = JSON.stringify({ hub_tenant_id: T, lot_id: randomUUID(), visites: [visite('tramtech.fr'), visite(), visite('www.app.veridian.site')] });
  const ts = String(Date.now());
  const nonce = randomBytes(18).toString('base64url');
  const r = await fetch(`${HUB_URL}/api/evenements/analytics/lot`, {
    method: 'POST',
    // vers-le-hub : lot de visites signé comme Analytics le signe (lib/delegation/jeton.ts `verifierAppel`).
    headers: { 'content-type': 'application/json', 'x-veridian-app': 'analytics', 'x-veridian-timestamp': ts, 'x-veridian-nonce': nonce, 'x-veridian-hub-signature': createHmac('sha256', secretDe('ANALYTICS_HUB_API_SECRET')).update(`${ts}.${nonce}.${corps}`).digest('hex') },
    body: corps,
    signal: AbortSignal.timeout(60_000),
  }).catch((e: Error) => {
    throw new NonAbouti(`Hub injoignable : ${e.message.slice(0, 80)}`);
  });
  const j = (await r.json().catch(() => null)) as { acceptes?: number; ignores?: { index: number; raison: string }[]; raison?: string; error?: string } | null;
  if (j?.raison) throw new NonAbouti(`lot non examiné : ${j.raison}`);
  if (r.status === 503) throw new NonAbouti(`CRM indisponible pour le relais : ${j?.error}`);
  expect([r.status, j?.ignores, j?.acceptes], JSON.stringify(j).slice(0, 300)).toEqual([200, [{ index: 0, raison: 'site_client' }, { index: 1, raison: 'site_absent' }], 1]);
  return `site client refusé (site_client), visite sans site refusée (site_absent), sous-domaine de veridian.site relayé au CRM`;
}, { timeout: 300_000 });
