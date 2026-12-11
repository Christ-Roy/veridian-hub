/**
 * Client de l'API admin du Hub (mêmes routes que le CLI `hub`).
 * Le secret vient de l'environnement (ADMIN_SECRET) ou de ~/credentials/.all-creds.env,
 * lu à l'exécution : jamais écrit dans le dépôt ni affiché.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';


import { APP_URL, HUB_URL } from './cibles';
import { NonAbouti } from './etat';
import { signatureVersApp } from './signature-app';

let secret: string | null = null;

/**
 * Un secret que SERT le Hub de staging, lu en mémoire par le jeton étroit de staging (VER-250, lecture seule), jamais affiché. Jamais le
 * mode `raw`, qui porte le jeton de management. Illisible : NON ABOUTI.
 */
export function secretServiStaging(nom: string): string {
  try {
    const { NOMAD_TOKEN: _lecture, ...env } = process.env;
    const s = execFileSync('nomad-v', ['var', 'staging', 'get', '-item', nom, 'nomad/jobs/hub-staging'], { env: env as NodeJS.ProcessEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (s.length >= 32) return s;
  } catch {
    /* traité ci-dessous */
  }
  throw new NonAbouti(`${nom} de staging illisible (nomad-v var staging)`);
}

function lireSecret(): string {
  if (secret) return secret;
  // Le secret suit le Hub visé : celui de la prod rend 401 au staging (22/11, cas 14 non abouti).
  const nom = /staging/.test(HUB_URL) ? 'ADMIN_SECRET_STAGING' : 'ADMIN_SECRET';
  if (process.env[nom]) return (secret = process.env[nom] as string);
  try {
    const txt = readFileSync(path.join(os.homedir(), 'credentials', '.all-creds.env'), 'utf8');
    for (const l of txt.split('\n')) {
      const m = l.match(new RegExp(`^\\s*${nom}\\s*=\\s*(.*)$`));
      if (m) return (secret = m[1].trim().replace(/^['"]|['"]$/g, ''));
    }
  } catch {
    /* tombe sur NonAbouti ci-dessous */
  }
  throw new NonAbouti(`secret admin du Hub introuvable (${nom} ou ~/credentials/.all-creds.env)`);
}

export type Reponse<T = any> = { status: number; json: T };

/**
 * Pendant un déploiement du Hub, ingress et proxys répondent à sa place : un 404 en texte brut,
 * ou un 502/503/504. Le 07/11, ce 404 a fait conclure « route absente » à une batterie entière,
 * lancée 2 s avant une mise en ligne. Le Hub, lui, répond toujours en JSON.
 */
function hubAbsent(r: Reponse): boolean {
  // Un refus écrit par la route (« crm_provision_failed ») n'est pas un Hub absent : il se lit (25/11, cas 42).
  if (typeof (r.json as { error?: unknown } | null)?.error === 'string') return false;
  if ([502, 503, 504].includes(r.status)) return true;
  return r.status === 404 && typeof (r.json as { non_json?: string })?.non_json === 'string';
}

/** Le plafond de l'API admin et un Hub en déploiement ne sont pas des résultats : on attend. */
export async function admin<T = any>(
  methode: 'GET' | 'POST' | 'PUT' | 'DELETE',
  route: string,
  corps?: unknown,
): Promise<Reponse<T>> {
  const fin = Date.now() + 180_000;
  for (let essai = 0; ; essai++) {
    const { reponse, attente } = await appelAdmin<T>(methode, route, corps);
    if (hubAbsent(reponse)) {
      if (Date.now() > fin) throw new NonAbouti(`Hub absent depuis 3 min (${route} → ${reponse.status})`);
      await new Promise((r) => setTimeout(r, 5_000));
      continue;
    }
    if (reponse.status !== 429 || essai >= 4) return reponse;
    await new Promise((r) => setTimeout(r, attente));
  }
}

async function appelAdmin<T>(
  methode: 'GET' | 'POST' | 'PUT' | 'DELETE',
  route: string,
  corps?: unknown,
): Promise<{ reponse: Reponse<T>; attente: number }> {
  let res: Response;
  try {
    res = await fetch(`${HUB_URL}/api/admin/${route}`, {
      method: methode,
      headers: {
        'x-admin-secret': lireSecret(),
        'content-type': 'application/json',
        'user-agent': 'Veridian-Systeme-SSO/1.0',
      },
      body: corps === undefined ? undefined : JSON.stringify(corps),
      signal: AbortSignal.timeout(45_000),
    });
  } catch (e) {
    throw new NonAbouti(`Hub injoignable (${route}) : ${(e as Error).message}`);
  }
  const txt = await res.text();
  let json: any = {};
  try {
    json = txt ? JSON.parse(txt) : {};
  } catch {
    json = { non_json: txt.slice(0, 200) };
  }
  const annonce = Number(res.headers.get('retry-after'));
  return {
    reponse: { status: res.status, json },
    attente: (Number.isFinite(annonce) && annonce > 0 ? annonce + 1 : 30) * 1000,
  };
}

/** Appel admin qui doit réussir, sinon NON ABOUTI (ce n'est pas l'objet testé). */
export async function adminOk<T = any>(
  methode: 'GET' | 'POST' | 'PUT' | 'DELETE',
  route: string,
  corps?: unknown,
): Promise<T> {
  const r = await admin<T>(methode, route, corps);
  if (r.status >= 300) {
    throw new NonAbouti(`API admin ${methode} ${route} → HTTP ${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  }
  return r.json;
}

export const usersCreate = (email: string, name: string) =>
  adminOk('POST', 'users/create', { email, name });
export const invite = (email: string, apps: string[], invitedBy: string) =>
  adminOk<{ invite_url: string }>('POST', 'onboarding/invite', {
    email,
    apps,
    sendEmail: false,
    invitedBy,
  });
export const impersonate = (email: string) =>
  adminOk<{ links: { hub: string; prospection: string | null; notifuse: string | null } }>(
    'POST',
    'impersonate',
    { email },
  );
export const lookup = (email: string) => admin('POST', 'users-lookup', { email });
export const planHub = (tenantId: string, app: 'prospection' | 'notifuse' | 'analytics' | 'crm', plan: string) =>
  adminOk('POST', `tenants/${tenantId}/plan`, { app, plan, reason: 'TEST SYSTEME SSO' });
export const statutNotifuse = (tenantId: string) =>
  adminOk<{ plan: string; status: string }>(
    'GET',
    `notifuse/status?tenantId=${encodeURIComponent(tenantId)}`,
  );
export const identite = (email: string, changement: { new_email?: string; name?: string }) =>
  adminOk<{ hub_user_id: string; email: string; name: string; push: Record<string, string> }>(
    'POST',
    'users/identity',
    { email, ...changement },
  );
export const reconcile = () => adminOk('POST', 'reconcile-trigger');
export const listTenants = () => adminOk<{ tenants: any[] }>('GET', 'list-tenants');
export const supprimerTenantHub = (email: string) =>
  admin('DELETE', 'delete-tenant', { email, confirm: true });
export const supprimerNotifuse = (tenantId: string) =>
  admin('DELETE', 'notifuse/delete', { tenantId, confirm: true });

/**
 * Rybbit ne crée aucun compte depuis le Hub (contrat §6bis.8.3 : le rebond répond
 * `user_not_in_app` tant que le compte n'existe pas). On passe par le script de la session
 * Rybbit, qui refuse toute adresse hors e2e-sso-*@veridian.site et borne le compte au site de test.
 */
const SCRIPT_RYBBIT =
  process.env.RYBBIT_COMPTE_E2E || path.join(os.homedir(), '.claude/skills/rybbit/scripts/compte-e2e-rybbit.sh');

/**
 * Délai par appel : connexion opérateur (jusqu'à 3 × 60 s d'attente sur un 429) puis plusieurs `nomad alloc exec`, chacun avec son jeton.
 * 90 s ne suffisaient pas sur un bastion saturé (27/11 : « sortie null », le script tué par le délai, deux comptes Rybbit restés).
 * Un délai dépassé se rejoue une fois : le script est idempotent (création refusée si l'organisation existe, retrait d'un absent = rien).
 */
const DELAI_RYBBIT_MS = Number(process.env.SSO_DELAI_RYBBIT_MS) || 300_000;

export function rybbitCompte(action: 'creer' | 'supprimer' | 'lier', email: string, hubUserId?: string) {
  if (!existsSync(SCRIPT_RYBBIT)) {
    throw new NonAbouti(`script de compte Rybbit introuvable (${SCRIPT_RYBBIT}, ou RYBBIT_COMPTE_E2E)`);
  }
  const args = hubUserId ? [action, email, hubUserId] : [action, email];
  for (let essai = 1; ; essai += 1) {
    try {
      execFileSync(SCRIPT_RYBBIT, args, { encoding: 'utf8', timeout: DELAI_RYBBIT_MS, killSignal: 'SIGTERM', stdio: ['ignore', 'pipe', 'pipe'] });
      return;
    } catch (e) {
      const err = e as { status?: number | null; signal?: string | null; stderr?: string };
      // Tué par le délai : pas de code de sortie, un signal. Jamais « sortie null ».
      const tue = err.status == null && Boolean(err.signal);
      if (tue && essai < 2) continue;
      const cause = tue ? `délai de ${DELAI_RYBBIT_MS / 1000} s dépassé ${essai} fois (signal ${err.signal})` : `sortie ${err.status}`;
      throw new NonAbouti(`compte Rybbit ${action} ${email} : ${cause} ${String(err.stderr ?? '').slice(0, 160)}`);
    }
  }
}

/**
 * Retrait de l'espace Twenty d'un compte de test au nettoyage (il est créé par `activerTwentyAuHub`).
 * Appel signé §6.1, secret lu au moment du test, jamais affiché.
 */
function secretTwenty(): string {
  // Le secret suit le Twenty visé : celui du staging signait aussi la prod, d'où un 401 au retrait (08/11/2026).
  return secretDe(new URL(APP_URL.twenty).hostname.includes('.staging.') ? 'CRM_HUB_API_SECRET_STAGING' : 'CRM_HUB_API_SECRET_PROD');
}

/** Appel signé du Hub vers Academy (prod seulement : le Hub de staging n'a pas Academy). Secret lu au moment du test, jamais affiché. */
export async function appelAcademy(chemin: string, corps: unknown): Promise<Response> {
  const body = JSON.stringify(corps);
  const url = `https://academy.app.veridian.site${chemin}`;
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...signatureVersApp('academy', secretDe('ACADEMY_HUB_API_SECRET'), 'POST', url, body) },
    body,
    signal: AbortSignal.timeout(30_000),
  });
}

export async function appelTwenty(methode: 'POST' | 'DELETE', chemin: string, corps?: unknown): Promise<Response> {
  const body = corps === undefined ? '' : JSON.stringify(corps);
  const url = `${APP_URL.twenty}${chemin}`;
  return fetch(url, {
    method: methode,
    headers: { 'content-type': 'application/json', ...signatureVersApp('crm', secretTwenty(), methode, url, body) },
    body: body || undefined,
    signal: AbortSignal.timeout(90_000),
  });
}

/**
 * Le chemin réel : l'admin active `twenty` pour le compte au Hub, qui crée l'espace par le provisioning
 * signé (CONTRAT-HUB §5.1). L'espace porte l'identifiant du tenant Hub, que le nettoyage retire.
 */
export async function activerTwentyAuHub(email: string): Promise<string> {
  const r = await admin<{ crm_workspace_id?: string; error?: string; detail?: string }>('POST', 'tenants/app-access', {
    user_email: email,
    app: 'twenty',
    enabled: true,
  });
  if (r.status === 503) throw new NonAbouti(`le Hub n'a pas le CRM configuré (${r.json?.detail ?? r.status})`);
  if (r.status !== 200 || !r.json?.crm_workspace_id) {
    throw new Error(`activation Twenty au Hub refusée : HTTP ${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  }
  return r.json.crm_workspace_id;
}

/** Marque une organisation de batterie comme « de test » au Hub (24 h) : ce qui est fermé aux clients s'y ouvre. */
export async function marquerTest(tenantId: string, poser = true): Promise<void> {
  const r = await admin('POST', `tenants/${tenantId}/test`, { poser });
  if (r.status !== 200) throw new NonAbouti(`marquage de test : HTTP ${r.status}`);
}

export async function retirerEspaceTwenty(tenantId: string): Promise<void> {
  const r = await appelTwenty('DELETE', `/api/tenants/${tenantId}`);
  if (!r.ok && r.status !== 404) throw new Error(`espace Twenty ${tenantId} non retiré : HTTP ${r.status}`);
}

/** Active Analytics au Hub (`app-access`), qui pose alors le plan chez Rybbit (free, sauf plan déjà posé). */
export async function activerAnalyticsAuHub(email: string): Promise<string | undefined> {
  const r = await admin<{ analytics_plan?: string }>('POST', 'tenants/app-access', { user_email: email, app: 'analytics', enabled: true });
  if (r.status !== 200) throw new Error(`activation Analytics au Hub refusée : HTTP ${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  return r.json?.analytics_plan;
}

/**
 * Un secret nommé, lu au moment du test, jamais affiché : l'ENVIRONNEMENT d'abord (batterie sous `lourd --navigateur --secrets`, 27/11 : rien
 * ne quitte le bastion qu'en mémoire), puis ~/credentials/.all-creds.env sur le bastion. Absent des deux : NON ABOUTI.
 */
export function secretDe(nom: string): string {
  const e = process.env[nom];
  if (e && e.trim()) return e.trim();
  try {
    const txt = readFileSync(path.join(os.homedir(), 'credentials', '.all-creds.env'), 'utf8');
    const m = txt.match(new RegExp(`^\\s*${nom}\\s*=\\s*(.*)$`, 'm'));
    if (m) return m[1].trim().replace(/^['"]|['"]$/g, '');
  } catch {
    /* tombe sur NonAbouti ci-dessous */
  }
  throw new NonAbouti(`${nom} introuvable (environnement ou ~/credentials/.all-creds.env)`);
}

/**
 * Plan lu CHEZ l'app, par sa découverte signée (`GET /api/users/by-email`), comme le lit `hub reconcile`.
 * `null` si l'app ne connaît pas le compte. Secret lu au moment du test, jamais affiché.
 */
export async function planDansApp(app: 'analytics' | 'twenty', email: string, hubUserId?: string | null): Promise<string[] | null> {
  const nom = app === 'analytics'
    ? 'ANALYTICS_HUB_API_SECRET'
    : new URL(APP_URL.twenty).hostname.includes('.staging.') ? 'CRM_HUB_API_SECRET_STAGING' : 'CRM_HUB_API_SECRET_PROD';
  const joint = hubUserId ? `&hub_user_id=${encodeURIComponent(hubUserId)}` : '';
  const url = `${APP_URL[app]}/api/users/by-email?email=${encodeURIComponent(email)}${joint}`;
  const r = await fetch(url, {
    headers: signatureVersApp(app === 'twenty' ? 'crm' : app, secretDe(nom), 'GET', url),
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  if (!r) throw new NonAbouti(`${app} : découverte injoignable`);
  if (r.status === 404) return null;
  if (!r.ok) throw new NonAbouti(`${app} : découverte HTTP ${r.status}`);
  const j = (await r.json().catch(() => null)) as { workspaces?: ({ plan?: string } & Record<string, unknown>)[] } | null;
  // Pour le verdict : chaque espace lu, ses identifiants et ses champs sans valeur d'adresse (un doublon se lit avec eux).
  espacesLus = (j?.workspaces ?? []).map((w) => Object.fromEntries(Object.entries(w).filter(([, v]) => typeof v !== 'string' || !v.includes('@'))));
  return (j?.workspaces ?? []).flatMap((w) => (w.plan ? [w.plan] : []));
}
let espacesLus: Record<string, unknown>[] = [];
/** Les espaces de la dernière découverte lue par `planDansApp`, sans adresse. */
export const derniersEspacesLus = (): Record<string, unknown>[] => espacesLus;
