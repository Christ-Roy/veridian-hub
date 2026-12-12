/**
 * Seul le PROPRIÉTAIRE d'une organisation fait naître son espace dans une app passée en OIDC (12/12, faille corrigée chez Analytics
 * en 089bf04 : le rôle « member » était inventé, un simple membre faisait naître l'espace comme propriétaire et prenait la place).
 * Organisation jetable : O propriétaire, M simple membre (sans rôle porté). Pour chaque app de APPS_OIDC, dans cet ordre :
 *   3. M entre seul par l'OIDC : aucun espace de l'organisation n'existe chez l'app, et M n'y possède rien ;
 *   1. O entre : l'espace de l'organisation naît, O en est le propriétaire ;
 *   2. M entre ensuite : il est dans l'espace (ou reste hors de lui), jamais propriétaire ; O l'est toujours.
 * Lecture : la découverte signée de l'app (`GET /api/users/by-email`, rôle natif et `hub_tenant_id`), comme `hub reconcile`.
 * Verdict par app ; une app qui ne laisse pas entrer O (non activée chez elle) est dite, non comptée comme passée.
 */
import type { Browser, BrowserContext } from '@playwright/test';

import { APP_URL, HUB_URL } from './lib/cibles';
import { cas, NonAbouti } from './lib/etat';
import { admin, lookup, secretDe } from './lib/hub-admin';
import { contexteDe } from './lib/monde';
import { creerCompteProuve, ouvrirApp, type Compte } from './lib/parcours';
import { signatureVersApp } from './lib/signature-app';

const ACADEMY = 'https://academy.app.veridian.site';
/** `parLeHub` : l'espace de cette app ne naît qu'à l'ouverture depuis le Hub (CRM : le Hub l'assure avant l'entrée OIDC). Le propriétaire entre
 * alors par sa tuile, comme un client ; le membre, lui, tape toujours l'adresse de l'app. `sousDomaine` : l'app finit sur l'hôte de l'espace. */
const APPS: Record<string, { entree: string; base: string; secret: string; parLeHub?: true; sousDomaine?: true }> = {
  analytics: { entree: `${APP_URL.analytics}/`, base: APP_URL.analytics, secret: 'ANALYTICS_HUB_API_SECRET' },
  prospection: { entree: `${APP_URL.prospection}/`, base: APP_URL.prospection, secret: 'PROSPECTION_HUB_API_SECRET' },
  notifuse: { entree: `${APP_URL.notifuse}/console/`, base: APP_URL.notifuse, secret: 'NOTIFUSE_HUB_API_SECRET' },
  academy: { entree: `${ACADEMY}/`, base: ACADEMY, secret: 'ACADEMY_HUB_API_SECRET' },
  crm: { entree: `${APP_URL.twenty}/`, base: APP_URL.twenty, secret: 'CRM_HUB_API_SECRET_PROD', parLeHub: true, sousDomaine: true },
};
const PROPRIETAIRE = /^(owner|proprietaire|propriétaire)$/i;
type Espace = { workspace_id?: string; role?: string; hub_tenant_id?: string | null };

/** Les espaces de ce compte chez l'app, reliés à CETTE organisation. */
async function espacesDe(app: string, c: Compte, tenantId: string): Promise<Espace[]> {
  const cible = APPS[app];
  const url = `${cible.base.replace(/\/+$/, '')}/api/users/by-email?email=${encodeURIComponent(c.email)}&hub_user_id=${encodeURIComponent(c.hubUserId)}`;
  const r = await fetch(url, { headers: signatureVersApp(app, secretDe(cible.secret), 'GET', url), signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!r) throw new NonAbouti(`${app} : découverte injoignable`);
  if (r.status === 404) return [];
  if (!r.ok) throw new NonAbouti(`${app} : découverte HTTP ${r.status}`);
  const j = (await r.json().catch(() => null)) as { workspaces?: Espace[] } | null;
  const tous = j?.workspaces ?? [];
  if (tous.length && tous.every((w) => w.hub_tenant_id === undefined)) throw new NonAbouti(`${app} : la découverte ne rend pas hub_tenant_id, l'organisation d'un espace ne se lit pas`);
  return tous.filter((w) => w.hub_tenant_id === tenantId);
}

/** Entre dans l'app par l'OIDC avec la seule session du Hub, et attend d'y être. */
async function entrer(browser: Browser, ctxHub: BrowserContext, app: string, qui: 'proprietaire' | 'membre'): Promise<void> {
  if (qui === 'proprietaire' && APPS[app].parLeHub) {
    await ouvrirApp(ctxHub, 'twenty');
    return;
  }
  const hub = new URL(HUB_URL).hostname;
  const cookies = (await ctxHub.storageState()).cookies.filter((c) => c.domain.replace(/^\./, '') === hub);
  const ctx = await browser.newContext({ storageState: { cookies, origins: [] } });
  try {
    const page = await ctx.newPage();
    await page.goto(APPS[app].entree, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => undefined);
    const base = new URL(APPS[app].base).hostname;
    const chez = (h: string) => h === base || (APPS[app].sousDomaine === true && h.endsWith(`.${base}`));
    await page
      .waitForURL((u) => chez(u.hostname) && !u.pathname.includes('/oidc/') && !u.pathname.startsWith('/auth/') && u.pathname !== '/welcome', { timeout: 45_000 })
      .catch(() => undefined);
    await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
    await page.waitForTimeout(2_000);
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

cas(null, 'naissance d\'un espace : seul le propriétaire le fait naître, un simple membre n\'en prend jamais la propriété (chaque app OIDC)', async ({ browser }) => {
  const O = await creerCompteProuve(browser, 'naiso');
  const M = await creerCompteProuve(browser, 'naism');
  const T = (await lookup(O.email)).json?.tenants?.[0] as { id: string } | undefined;
  if (!T) throw new NonAbouti('organisation du propriétaire introuvable');
  const ajout = await admin('POST', `tenants/${T.id}/members`, { email: M.email, role: 'member' });
  if (![200, 201, 207].includes(ajout.status)) throw new NonAbouti(`membre non ajouté : HTTP ${ajout.status}`);
  // Les apps à réserve s'activent au Hub, comme un client le ferait (sans créer d'espace chez l'app).
  for (const app of ['analytics', 'academy', 'crm']) await admin('POST', 'tenants/app-access', { user_email: O.email, app, enabled: true }).catch(() => undefined);
  const hubO = await contexteDe(browser, O);
  const hubM = await contexteDe(browser, M);
  const verdicts: string[] = [];
  const echecs: string[] = [];
  try {
    for (const app of Object.keys(APPS)) {
      try {
        // 3. le membre seul ne fait rien naître, et ne prend jamais la propriété d'un espace né par ailleurs (Hub : activation,
        // document d'organisation). Relevé AVANT son entrée : ce qui existait déjà n'est pas mis à son compte.
        const avant = (await espacesDe(app, O, T.id)).length + (await espacesDe(app, M, T.id)).length;
        await entrer(browser, hubM, app, 'membre');
        const mSeul = await espacesDe(app, M, T.id);
        const oApresMembre = await espacesDe(app, O, T.id);
        if (!avant && mSeul.length + oApresMembre.length) {
          echecs.push(`${app} : un simple membre seul a fait naître l'espace (membre ${mSeul.map((e) => e.role).join(',') || '-'}, propriétaire ${oApresMembre.map((e) => e.role).join(',') || '-'})`);
          continue;
        }
        if (mSeul.some((e) => PROPRIETAIRE.test(e.role ?? ''))) {
          echecs.push(`${app} : un simple membre entré seul est propriétaire de l'espace de l'organisation`);
          continue;
        }
        // 1. le propriétaire entre : l'espace existe (né par lui, ou déjà né côté Hub), il en est le propriétaire
        await entrer(browser, hubO, app, 'proprietaire');
        const deO = await espacesDe(app, O, T.id);
        if (!deO.length) {
          verdicts.push(`${app} : non mesurée (aucun espace de l'organisation après l'entrée du propriétaire : app non activée chez elle ?)`);
          continue;
        }
        if (!deO.some((e) => PROPRIETAIRE.test(e.role ?? ''))) {
          echecs.push(`${app} : le propriétaire n'est pas propriétaire de l'espace né (${deO.map((e) => e.role).join(',')})`);
          continue;
        }
        // 2. le membre entre ensuite, sans prendre la propriété
        await entrer(browser, hubM, app, 'membre');
        const deM = await espacesDe(app, M, T.id);
        const OEncore = (await espacesDe(app, O, T.id)).some((e) => PROPRIETAIRE.test(e.role ?? ''));
        if (deM.some((e) => PROPRIETAIRE.test(e.role ?? ''))) echecs.push(`${app} : le simple membre est devenu propriétaire`);
        else if (!OEncore) echecs.push(`${app} : le propriétaire a perdu la propriété après l'entrée du membre`);
        else verdicts.push(`${app} : ${avant ? 'espace né côté Hub avant toute entrée' : 'né par le propriétaire'}, propriétaire = le propriétaire ; membre ${deM.length ? `entré (${deM.map((e) => e.role).join(',')})` : 'hors de l\'espace'}, jamais propriétaire`);
      } catch (e) {
        if (e instanceof NonAbouti) verdicts.push(`${app} : non mesurée (${e.message})`);
        else throw e;
      }
    }
  } finally {
    await hubO.close().catch(() => undefined);
    await hubM.close().catch(() => undefined);
  }
  if (echecs.length) throw new Error(`${echecs.join(' ; ')}${verdicts.length ? ` (par ailleurs : ${verdicts.join(' ; ')})` : ''}`);
  if (!verdicts.some((v) => v.includes('jamais propriétaire'))) throw new NonAbouti(`aucune app mesurée : ${verdicts.join(' ; ')}`);
  return verdicts.join(' ; ');
}, { timeout: 1_500_000 });
