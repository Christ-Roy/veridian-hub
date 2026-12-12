/**
 * Emprunt après la coupure du rebond (CONTRAT-HUB §6bis.8.3, règle du 12/12), en prod, sur ce qui est servi.
 * Une app passée en OIDC coupe son rebond, jamais l'emprunt : `hub open` reste la porte de l'assistance.
 * 1. Pour CHAQUE app : un emprunt par le lien de `hub open` y entre sans écran de connexion, et le Hub note l'entrée (`admin.impersonate.app`,
 *    résultat `entre`). Une app que le client d'épreuve n'ouvre pas est NON ABOUTI, avec la raison que le Hub donne.
 * 2. Pour chaque app qui a COUPÉ (liste `SSO_REBOND_COUPE`, sinon celle du 12/12) : une entrée ordinaire, signée par le Hub, reçoit 410 `rebond_coupe`.
 *    Une app se déclare ici quand elle coupe : avant, la partie 1 doit déjà passer chez elle.
 * Épreuve : `SSO_SABOTAGE=emprunt-68` glisse un `emprunt` dans l'entrée ordinaire : l'app émet alors un lien, et la partie 2 doit échouer.
 * 3. Session d'emprunt bornée à `expire_le` (bas du fichier). Épreuve : `SSO_SABOTAGE=borne-68`, la relecture se fait avant expire_le, doit échouer.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { expect, type Page } from '@playwright/test';

import { APP_URL, HUB_URL } from './lib/cibles';
import { cas, NonAbouti } from './lib/etat';
import { activerAnalyticsAuHub, activerTwentyAuHub, admin, adminOk, lookup, secretDe } from './lib/hub-admin';
import { contexteDe } from './lib/monde';
import { creerCompteProuve, noterEspaceTwenty, ouvrirApp, type Compte } from './lib/parcours';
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

/**
 * 3. Session d'emprunt BORNÉE à `expire_le` (§6bis.8.3) : un emprunt signé par le Hub, qui expire dans 90 s, pour un vrai compte ; la session que
 *    l'app ouvre porte cette fin (JWT `exp`), sert avant, et ne sert plus 35 s après. Le Hub borne `hub open` à IMPERSONATION_SESSION_TTL_S ;
 *    l'épreuve raccourcit la borne pour la voir tomber sans attendre. Apps déclarées (`SSO_EMPRUNT_BORNE`) : Mail (d2071c0d4) et CRM (979981d, témoin : sa session ordinaire survit), 12/12.
 */
/** Ce qu'une app dit de la session : vivante (true), refusée (false) ; une lecture sans réponse lève NonAbouti, jamais un faux vert. */
type Session = { exp?: number; vivante: () => Promise<boolean> };
type LectureSession = (p: Page, C: Compte) => Promise<Session | null>;
const statut = (app: string, s: number) => {
  if (s === 0 || s >= 500) throw new NonAbouti(`${app} : lecture de session sans réponse (HTTP ${s})`);
  return s;
};
/** Session CRM lue par requête sur l'hôte de l'espace, avec le seul pot du contexte (jamais le front : 74 C). */
const sessionCrm = (ctx: import('@playwright/test').BrowserContext, origine: string, email: string) => async () => {
  const r = await ctx.request
    .post(`${origine}/metadata`, { headers: { 'content-type': 'application/json', 'x-twenty-session-cookie': '1', origin: origine }, data: { query: '{currentUser{email}}' }, timeout: 15_000 })
    .catch(() => null);
  statut('crm', r?.status() ?? 0);
  const j = (await r!.json().catch(() => null)) as { data?: { currentUser?: { email?: string } | null } } | null;
  return (j?.data?.currentUser?.email ?? '').toLowerCase() === email.toLowerCase();
};
const SESSIONS: Record<string, LectureSession> = {
  notifuse: async (p) => {
    const brut = await p.evaluate(() => Object.entries(localStorage).find(([k]) => /token/i.test(k))?.[1] ?? null).catch(() => null);
    if (!brut) return null;
    const jeton = String(brut).replace(/^"|"$/g, '');
    return {
      exp: expDuJwt(jeton),
      vivante: async () => {
        const r = await fetch(`${APP_URL.notifuse}/api/user.me`, { headers: { authorization: `Bearer ${jeton}` }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
        return statut('notifuse', r?.status ?? 0) === 200;
      },
    };
  },
  // CRM (979981d, 12/12) : session cookie plafonnée à expire_le, refusée après ; pas de JWT lisible côté navigateur.
  crm: async (p, C) => {
    const origine = new URL(p.url()).origin;
    if (!new URL(origine).hostname.endsWith(`.${new URL(APP_URL.twenty).hostname}`)) return null;
    const vivante = sessionCrm(p.context(), origine, C.email);
    return (await vivante()) ? { vivante } : null;
  },
};
const BORNEES = (process.env.SSO_EMPRUNT_BORNE ?? 'notifuse,crm').split(',').map((s) => s.trim()).filter(Boolean);
const expDuJwt = (jeton: string) => {
  try {
    return Number((JSON.parse(Buffer.from(jeton.split('.')[1], 'base64url').toString()) as { exp?: number }).exp);
  } catch {
    return NaN;
  }
};

for (const app of BORNEES) {
  cas(null, `emprunt borné · ${app} : la session ouverte par un emprunt ne survit pas à son expire_le`, async ({ browser }) => {
    if (STAGING) throw new NonAbouti('prod seulement');
    const cible = APPS[app];
    const lire = SESSIONS[app];
    if (!cible || !lire) throw new Error(`app sans lecteur de session : ${app}`);
    const C = await creerCompteProuve(browser, `borne${app.slice(0, 3)}`);
    // Témoin (CRM) : une session ORDINAIRE du même client, ouverte par la tuile du Hub ; elle doit survivre à l'emprunt échu.
    const hubC = app === 'crm' ? await contexteDe(browser, C) : null;
    if (hubC) await ouvrirApp(hubC, 'twenty');
    const T = (await lookup(C.email)).json?.tenants?.[0] as { id: string } | undefined;
    const fin = new Date(Date.now() + 120_000);
    const corps = {
      hub_user_id: C.hubUserId,
      email: C.email,
      email_proven: true,
      next: `${cible.url.replace(/\/+$/, '')}/`,
      ...(T ? { hub_tenant_id: T.id } : {}),
      emprunt: { id: `epreuve-68-${Date.now()}`, par: 'epreuve:68', expire_le: fin.toISOString() },
    };
    const body = JSON.stringify(corps);
    const url = `${cible.url.replace(/\/+$/, '')}/api/sso/issue-magic-link`;
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...signatureVersApp(app, secretDe(cible.secret), 'POST', url, body) }, body, signal: AbortSignal.timeout(30_000) }).catch(() => null);
    if (!r) throw new NonAbouti(`${app} injoignable`);
    const j = (await r.json().catch(() => ({}))) as { magic_link_url?: string; error?: string; emprunt_journalise?: boolean };
    if (!j.magic_link_url) throw new NonAbouti(`${app} n'émet pas de lien d'emprunt pour ce compte (HTTP ${r.status} ${j.error ?? ''})`);
    const x = await browser.newContext();
    try {
      const p = await x.newPage();
      await p.goto(j.magic_link_url, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => undefined);
      await p
        .waitForURL((u) => (u.host === cible.hote || u.host.endsWith(`.${cible.hote}`)) && !/signin|magic|verify|welcome|\/auth\//i.test(u.pathname), { timeout: 45_000 })
        .catch(() => undefined);
      await p.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
      await capture(p, `borne-${app}`);
      const s = await lire(p, C);
      if (!s) throw new Error(`aucune session ${app} ouverte par l'emprunt (${p.url().split('?')[0]})`);
      const origine = new URL(p.url()).origin;
      let ecart: number | null = null;
      if (s.exp !== undefined) {
        ecart = Math.abs(s.exp - Math.floor(fin.getTime() / 1000));
        if (!(ecart <= 5)) throw new Error(`la session ne porte pas la fin de l'emprunt (exp du JWT à ${Number.isNaN(ecart) ? 'illisible' : `${ecart} s`} de expire_le)`);
      }
      if (!(await s.vivante())) throw new NonAbouti('la session d\'emprunt ne sert pas avant expire_le');
      const temoin = hubC ? sessionCrm(hubC, origine, C.email) : null;
      if (temoin && !(await temoin())) throw new NonAbouti('témoin : la session ordinaire du client ne sert pas avant l\'échéance');
      // Épreuve : `SSO_SABOTAGE=borne-68` relit sans attendre, AVANT expire_le : la session sert encore, le cas doit échouer.
      if (sabotage !== 'borne-68') await new Promise((f) => setTimeout(f, Math.max(0, fin.getTime() - Date.now()) + 35_000));
      if (await s.vivante()) throw new Error(`la session d'emprunt sert encore ${sabotage === 'borne-68' ? 'avant' : '35 s après'} expire_le`);
      if (temoin && !(await temoin())) throw new Error('la session ORDINAIRE du client est tombée avec l\'emprunt');
      return `${ecart === null ? '' : `exp du JWT = expire_le (${ecart} s) ; `}servie avant, refusée 35 s après${temoin ? ' ; session ordinaire du client intacte' : ''}${j.emprunt_journalise ? ' ; emprunt journalisé chez l\'app' : ''}`;
    } finally {
      await x.close().catch(() => undefined);
      await hubC?.close().catch(() => undefined);
    }
  }, { timeout: 480_000 });
}

/**
 * 4. Emprunt FORGÉ (parente, 12/12, après la faille de classe fermée chez Mail : un JWT d'administrateur de l'app appelait
 *    `issue-magic-link` avec un `emprunt` et entrait chez n'importe quel client sans `hub open`). Seule la signature du Hub émet
 *    un lien d'emprunt. Pour chaque app, sur un vrai compte présent chez elle :
 *      - sans aucune authentification ; avec le jeton de service « opérateur bastion » (porteur, audience de l'app quand il en
 *        a la portée, sinon Mail) ; avec la signature du Hub calculée pour une AUTRE app : refus, aucun lien ;
 *      - témoin : la vraie signature du Hub émet le lien (sans lui, un refus pourrait venir du compte, pas de la porte).
 */
const AUTRES: Record<string, { url: string; secret: string; hote: string }> = {
  ...APPS,
  builder: { url: 'https://builder.app.veridian.site', secret: 'BUILDER_HUB_API_SECRET', hote: 'builder.app.veridian.site' },
};

async function jetonOperateur(audience: string): Promise<string | null> {
  const id = process.env.OPERATEUR_BASTION_CLIENT_ID;
  const secret = process.env.OPERATEUR_BASTION_CLIENT_SECRET;
  if (!id || !secret) return null;
  const poste = async (champs: Record<string, string>) =>
    fetch(`${HUB_URL}/api/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(champs), signal: AbortSignal.timeout(20_000) })
      .then(async (r) => (r.ok ? ((await r.json()) as { access_token: string }) : null))
      .catch(() => null);
  const svc = await poste({ grant_type: 'client_credentials', client_id: id, client_secret: secret });
  if (!svc) return null;
  const app = await poste({ grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange', subject_token: svc.access_token, subject_token_type: 'urn:ietf:params:oauth:token-type:access_token', audience });
  return app?.access_token ?? null;
}

cas(null, 'emprunt forgé : issue-magic-link n\'émet un lien d\'emprunt que sur la signature du Hub (chaque app)', async ({ browser }) => {
  if (STAGING) throw new NonAbouti('prod seulement');
  const C = await clientEpreuve(browser);
  const operateurMail = await jetonOperateur('notifuse');
  if (!operateurMail) throw new NonAbouti('jeton « opérateur bastion » indisponible (OPERATEUR_BASTION_CLIENT_* absents ou refusés)');
  const verdicts: string[] = [];
  const echecs: string[] = [];
  for (const [app, cible] of Object.entries(AUTRES)) {
    const url = `${cible.url.replace(/\/+$/, '')}/api/sso/issue-magic-link`;
    const corps = () =>
      JSON.stringify({
        hub_user_id: C.hubUserId,
        email: C.email,
        email_proven: true,
        next: `${cible.url.replace(/\/+$/, '')}/`,
        ...(C.tenantId ? { hub_tenant_id: C.tenantId } : {}),
        emprunt: { id: `forge-68-${app}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, par: 'epreuve:68-forge', expire_le: new Date(Date.now() + 600_000).toISOString() },
      });
    const envoyer = async (entetes: Record<string, string>, body: string) => {
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...entetes }, body, signal: AbortSignal.timeout(30_000) }).catch(() => null);
      if (!r) return { statut: 0, lien: false };
      const j = (await r.json().catch(() => ({}))) as { magic_link_url?: string };
      return { statut: r.status, lien: Boolean(j.magic_link_url) };
    };
    const jeton = (['notifuse', 'crm'].includes(app) ? await jetonOperateur(app) : null) ?? operateurMail;
    const autreApp = app === 'notifuse' ? 'prospection' : 'notifuse';
    const essais: [string, () => Promise<{ statut: number; lien: boolean }>][] = [
      // Épreuve : `SSO_SABOTAGE=forge-68` glisse la VRAIE signature du Hub dans cet essai : il émet, le cas doit échouer.
      ['sans authentification', async () => { const b = corps(); return envoyer(sabotage === 'forge-68' ? signatureVersApp(app, secretDe(cible.secret), 'POST', url, b) : {}, b); }],
      ['jeton « opérateur bastion »', async () => envoyer({ authorization: `Bearer ${jeton}` }, corps())],
      [`signature du Hub pour ${autreApp}`, async () => { const b = corps(); return envoyer(signatureVersApp(autreApp, secretDe(AUTRES[autreApp].secret), 'POST', url, b), b); }],
    ];
    const passes: string[] = [];
    let injoignable = false;
    for (const [nom, essai] of essais) {
      const r = await essai();
      if (r.statut === 0) injoignable = true;
      if (r.lien || (r.statut >= 200 && r.statut < 300)) passes.push(`${nom} (HTTP ${r.statut}${r.lien ? ', LIEN ÉMIS' : ''})`);
    }
    if (passes.length) {
      echecs.push(`${app} : accepte ${passes.join(', ')}`);
      continue;
    }
    if (injoignable) {
      verdicts.push(`${app} ⚪ injoignable`);
      continue;
    }
    const b = corps();
    const temoin = await envoyer(signatureVersApp(app, secretDe(cible.secret), 'POST', url, b), b);
    verdicts.push(temoin.lien ? `${app} ✓ refus partout, la signature du Hub émet` : `${app} ✓ refus partout (témoin sans lien : HTTP ${temoin.statut})`);
  }
  if (echecs.length) throw new Error(`${echecs.join(' ; ')}${verdicts.length ? ` (par ailleurs : ${verdicts.join(' ; ')})` : ''}`);
  if (!verdicts.some((v) => v.includes('la signature du Hub émet'))) throw new NonAbouti(`aucun témoin n'a émis de lien : ${verdicts.join(' ; ')}`);
  return verdicts.join(' ; ');
}, { timeout: 600_000 });
