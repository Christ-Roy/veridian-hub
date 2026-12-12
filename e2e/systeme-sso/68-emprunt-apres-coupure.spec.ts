/**
 * Emprunt après la coupure du rebond (CONTRAT-HUB §6bis.8.3, règle du 12/12), en prod, sur ce qui est servi.
 * Une app passée en OIDC coupe son rebond, jamais l'emprunt : `hub open` reste la porte de l'assistance.
 * 1. Pour CHAQUE app : un emprunt par le lien de `hub open` y entre sans écran de connexion, et le Hub note l'entrée (`admin.impersonate.app`,
 *    résultat `entre`). Une app que le client d'épreuve n'ouvre pas est NON ABOUTI, avec la raison que le Hub donne.
 * 2. Pour chaque app qui a COUPÉ (liste `SSO_REBOND_COUPE`, sinon celle du 12/12) : une entrée ordinaire, signée par le Hub, reçoit 410 `rebond_coupe`.
 *    Une app se déclare ici quand elle coupe : avant, la partie 1 doit déjà passer chez elle.
 * Épreuve : `SSO_SABOTAGE=emprunt-68` glisse un `emprunt` dans l'entrée ordinaire : l'app émet alors un lien, et la partie 2 doit échouer.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { expect, type Page } from '@playwright/test';

import { APP_URL, HUB_URL } from './lib/cibles';
import { cas, NonAbouti } from './lib/etat';
import { activerAnalyticsAuHub, activerTwentyAuHub, admin, adminOk, lookup, secretDe } from './lib/hub-admin';
import { creerCompteProuve, noterEspaceTwenty, type Compte } from './lib/parcours';
import { signatureVersApp } from './lib/signature-app';
import { RUN_DIR } from './lib/versions';

const ACADEMY = 'https://academy.app.veridian.site';
/** Adresse et secret signés de chaque app, comme `lib/auth/bounce-apps.ts` du Hub. */
const APPS: Record<string, { url: string; secret: string; hote: string }> = {
  academy: { url: ACADEMY, secret: 'ACADEMY_HUB_API_SECRET', hote: new URL(ACADEMY).host },
  prospection: { url: APP_URL.prospection, secret: 'PROSPECTION_HUB_API_SECRET', hote: new URL(APP_URL.prospection).host },
  analytics: { url: APP_URL.analytics, secret: 'ANALYTICS_HUB_API_SECRET', hote: new URL(APP_URL.analytics).host },
  notifuse: { url: APP_URL.notifuse, secret: 'NOTIFUSE_HUB_API_SECRET', hote: new URL(APP_URL.notifuse).host },
  crm: { url: APP_URL.twenty, secret: 'CRM_HUB_API_SECRET_PROD', hote: new URL(APP_URL.twenty).host },
};
/** Apps qui ont coupé leur rebond (12/12 : Academy, Prospection, Analytics, puis Mail et CRM). Une app s'y ajoute le jour où elle coupe. */
const COUPEES = (process.env.SSO_REBOND_COUPE ?? 'academy,prospection,analytics,notifuse,crm').split(',').map((s) => s.trim()).filter(Boolean);
const sabotage = process.env.SSO_SABOTAGE ?? '';
const STAGING = /staging/.test(HUB_URL);

type Lien = { emprunt: string; links: Record<string, string | null>; apps: { app: string; etat: string; entrable: boolean; detail: string }[] };
type Ligne = { id: string; action: string; payload: Record<string, unknown> | null };

const ouvrir = (email: string) => adminOk<Lien>('POST', 'impersonate', { email, raison: 'épreuve système 68' });
const journal = async (): Promise<Ligne[]> => (await adminOk<{ events: Ligne[] }>('GET', 'audit-log?action=admin.impersonate.app&limit=200')).events;
const capture = async (p: Page, nom: string) => {
  mkdirSync(join(RUN_DIR, 'captures'), { recursive: true });
  await p.screenshot({ path: join(RUN_DIR, 'captures', `68-${nom}.png`) });
};

/** Un client d'épreuve qui ouvre le plus d'apps possible : CRM, Analytics, Academy activés au Hub. */
async function clientEpreuve(browser: Parameters<typeof creerCompteProuve>[0]): Promise<Compte> {
  const c = await creerCompteProuve(browser, 'empr68');
  await activerTwentyAuHub(c.email);
  const T = (await lookup(c.email)).json?.tenants?.[0] as { id: string } | undefined;
  if (!T) throw new NonAbouti('compte client sans organisation');
  noterEspaceTwenty(c.email, T.id);
  await activerAnalyticsAuHub(c.email).catch(() => undefined);
  await admin('POST', 'tenants/app-access', { user_email: c.email, app: 'academy', enabled: true }).catch(() => undefined);
  return { ...c, tenantId: T.id };
}

// Un seul cas pour toutes les apps : un client d'épreuve, un verdict par app. Un cas par app recréait le client à chaque relance de
// worker après un échec (12/12 : délais dépassés en cascade).
cas(null, 'emprunt après coupure : hub open entre dans chaque app sans écran de connexion, l\'entrée est au journal du Hub', async ({ browser }) => {
  if (STAGING) throw new NonAbouti('prod seulement : les apps coupées sont celles de la prod');
  const C = await clientEpreuve(browser);
  const verdicts: string[] = [];
  const echecs: string[] = [];
  for (const app of Object.keys(APPS)) {
    const lien = await ouvrir(C.email);
    const etat = lien.apps.find((a) => a.app === app);
    if (!etat?.entrable || !lien.links[app]) {
      verdicts.push(`${app} : non mesurée (${etat?.etat ?? 'absente'})`);
      continue;
    }
    const x = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    try {
      const p = await x.newPage();
      await p.goto(lien.links[app] as string, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => undefined);
      await p.waitForURL((u) => u.host === APPS[app].hote || u.host.endsWith(`.${APPS[app].hote}`), { timeout: 45_000 }).catch(() => {});
      await p.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => {});
      await p.waitForTimeout(2_000);
      await capture(p, app);
      const ici = new URL(p.url());
      const ligne = (await journal()).find((y) => y.payload?.emprunt === lien.emprunt && y.payload?.app === app);
      const motif =
        ici.host === new URL(HUB_URL).host ? `resté au Hub (${p.url().split('?')[0]})`
        : ici.pathname.includes('/auth/bounce/error') ? 'page d\'erreur du rebond'
        : (await p.locator('input[type=password]').count()) > 0 ? 'écran de connexion de l\'app'
        : ligne?.payload?.resultat !== 'entre' ? `journal du Hub : ${String(ligne?.payload?.resultat ?? 'aucune entrée')}`
        : null;
      if (motif) echecs.push(`${app} : ${motif}`);
      else verdicts.push(`${app} : entré${ligne?.payload?.app_journalise === true ? ', emprunt journalisé chez l\'app' : ''}`);
    } finally {
      await x.close().catch(() => undefined);
    }
  }
  if (echecs.length) throw new Error(`${echecs.join(' ; ')}${verdicts.length ? ` (par ailleurs : ${verdicts.join(' ; ')})` : ''}`);
  if (!verdicts.some((v) => v.includes(': entré'))) throw new NonAbouti(`aucune app mesurée : ${verdicts.join(' ; ')}`);
  return verdicts.join(' ; ');
}, { timeout: 900_000 });

for (const app of COUPEES) {
  cas(null, `rebond coupé · ${app} : une entrée ordinaire signée par le Hub reçoit 410 rebond_coupe`, async () => {
    if (STAGING) throw new NonAbouti('prod seulement');
    const cible = APPS[app];
    if (!cible) throw new Error(`app inconnue dans SSO_REBOND_COUPE : ${app}`);
    // Aucun compte réel : la coupure refuse une entrée ordinaire avant de chercher le compte.
    const corps: Record<string, unknown> = { hub_user_id: crypto.randomUUID(), email: `e2e-68-${Date.now()}@veridian.site`, email_proven: true, next: `${cible.url.replace(/\/+$/, '')}/` };
    if (sabotage === 'emprunt-68') corps.emprunt = { id: 'sabotage-68', par: 'cle:ADMIN_SECRET', expire_le: new Date(Date.now() + 600_000).toISOString() };
    const body = JSON.stringify(corps);
    const url = `${cible.url.replace(/\/+$/, '')}/api/sso/issue-magic-link`;
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...signatureVersApp(app, secretDe(cible.secret), 'POST', url, body) },
      body,
      signal: AbortSignal.timeout(30_000),
    }).catch(() => null);
    if (!r) throw new NonAbouti(`${app} injoignable`);
    const j = (await r.json().catch(() => ({}))) as { error?: string; code?: string; magic_link_url?: string };
    expect(j.magic_link_url, `${app} : aucun lien pour une entrée ordinaire`).toBeUndefined();
    expect(r.status, `${app} : HTTP ${r.status} ${JSON.stringify(j).slice(0, 120)}`).toBe(410);
    expect(j.error ?? j.code).toBe('rebond_coupe');
    return 'HTTP 410 rebond_coupe';
  });
}
