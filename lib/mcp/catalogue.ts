/**
 * Catalogue d'un utilisateur : les outils du Hub, plus ceux que chaque app inscrite au registre
 * (`mcp_apps`) lui rend par `tools/list`. Le Hub ne connaît aucun outil d'app : il les relit
 * (cache 5 min par app et par utilisateur) et les nomme `<app>.<outil>`.
 */
import type { PrismaClient } from '@prisma/client';

import { cacheEchecs, cacheOutils, cle, oublierUtilisateur, TTL_ECHEC_MS, TTL_OUTILS_MS } from './cache';
import { AppInjoignable, CompteAbsent, SessionApp, type OutilApp, type SessionOutils } from './client-app';
import { estService, compteDeService } from './comptes-service';
import { signerPourApp, signerPourServiceApp } from './identite';
import type { Appelant } from './oauth';
import type { Provisionneur } from './provisionneurs';

import { servicesDe, sessionExterne } from '@/lib/connecteurs/porte';
import type { Deps as DepsConnecteur } from '@/lib/connecteurs/sortie';
import { fermees, type DbObligation, type Fermee, type Preuve } from '@/lib/federation/obligation';
import { appsAccessibles } from '@/lib/tenant-apps/acces';

export { viderCache } from './cache';

export type Db = Pick<PrismaClient, 'mcpApp' | 'tenantApp' | 'tenant' | 'tenantTrial' | 'tenantMember' | 'organisation' | 'oauthServiceAccount'> & DbObligation & Partial<Pick<PrismaClient, 'connexionExterne' | 'connecteurClient' | 'connecteurOutilVu' | 'auditLog' | 'user'>>;

export type Outil = {
  nom: string;
  app: string;
  description: string;
  inputSchema: unknown;
  annotations?: Record<string, unknown>;
  /** Nom de l'outil chez l'app. */
  local: string;
  /** Outil d'un service extérieur : d'où vient son texte. Jamais jouable par un programme. */
  externe?: string;
};

export type AppInscrite = { appKey: string; label: string; mcpUrl: string; /** Service extérieur relié par la personne : son jeton à elle, aucune identité signée par le Hub. */ externe?: true };

export type Deps = {
  fetchImpl?: typeof fetch;
  maintenant?: () => number;
  /** Création de compte par app (défaut : ceux du Hub, lib/mcp/provisionneurs.ts). */
  provisionneurs?: Record<string, Provisionneur>;
  /** La base, pour le jeton d'un service extérieur. */
  db?: Db;
  /** Épreuve : service extérieur jetable. */
  connecteur?: DepsConnecteur;
  delaiExterneMs?: number;
  /** Options des sessions d'app (mode programme). */
  session?: ConstructorParameters<typeof SessionApp>[3];
  /** Rôle dans l'organisation choisie, signé avec tenant_id. */
  orgRole?: string;
  /** Offrir le mode programme : la porte publique seulement. */
  programme?: boolean;
  /** Moteur des programmes (tests) ; défaut : la passerelle. */
  ouvrirMoteur?: import('./programme').OuvrirMoteur;
  delaiProgrammeMs?: number;
};

/** Apps du registre ouvertes à cet utilisateur. */
export async function appsDe(db: Db, hubUserId: string, preuve: Preuve): Promise<AppInscrite[]> {
  const apps = await db.mcpApp.findMany({ where: { enabled: true }, orderBy: { appKey: 'asc' } });
  const besoinActivation = apps.filter((a) => a.acces !== 'tous').map((a) => a.appKey);
  // Usage « action » (lib/tenant-apps/acces.ts, 30/11) : ouvert par défaut seulement là où une organisation VIVANTE de ce compte a son
  // espace noté, jamais pour une organisation suspendue ou écartée par la preuve (cas 26) ; coupure explicite et apps réservées : fermées.
  const actives = await appsAccessibles(db, hubUserId, besoinActivation, 'action', { sauf: besoinActivation.length ? (await fermees(db, hubUserId, preuve)).map((f) => f.tenantId) : [] });
  return apps
    .filter((a) => a.acces === 'tous' || actives.has(a.appKey))
    .map((a) => ({ appKey: a.appKey, label: a.label, mcpUrl: a.mcpUrl }));
}

export type DbEspaces = Pick<PrismaClient, 'tenant' | 'tenantMember' | 'oauthServiceAccount'> & DbObligation;
export type Espace = { id: string; nom: string; slug: string; role: string };

/** Espaces où l'utilisateur agit : les siens, et ceux dont il est membre. Un espace suspendu n'en est pas (VER-245). */
export async function espacesDe(db: DbEspaces, hubUserId: string, preuve: Preuve): Promise<Espace[]> {
  return (await tousEspaces(db, hubUserId, preuve)).vivants;
}

/** Les mêmes, avec ceux qui sont suspendus, et ceux que cette preuve n'ouvre pas, à part : ils se disent, ils ne s'ouvrent pas. */
export async function tousEspaces(db: DbEspaces, hubUserId: string, preuve: Preuve): Promise<{ vivants: Espace[]; suspendus: Espace[]; fermes: (Espace & Pick<Fermee, 'fournisseur' | 'porte'>)[] }> {
  // Compte de service (VER-283) : son organisation, et rien d'autre. Un compte plateforme n'a aucun espace.
  if (estService(hubUserId)) return espacesDuService(db, compteDeService(hubUserId));
  const champs = { id: true, name: true, slug: true, status: true } as const;
  const [siens, membre] = await Promise.all([
    db.tenant.findMany({ where: { userId: hubUserId, deletedAt: null }, select: champs, orderBy: { createdAt: 'asc' } }),
    db.tenantMember.findMany({ where: { userId: hubUserId, deletedAt: null }, select: { tenantId: true, role: true } }),
  ]);
  const autres = membre.filter((m) => !siens.some((t) => t.id === m.tenantId));
  const lus = autres.length
    ? await db.tenant.findMany({ where: { id: { in: autres.map((m) => m.tenantId) }, deletedAt: null }, select: champs })
    : [];
  const tous = [
    ...siens.map((t) => ({ id: t.id, nom: t.name, slug: t.slug, role: 'proprietaire', status: t.status })),
    ...lus.map((t) => ({ id: t.id, nom: t.name, slug: t.slug, role: autres.find((m) => m.tenantId === t.id)?.role ?? 'membre', status: t.status })),
  ];
  // Le nom d'une organisation est celui qu'elle s'est donné (`organisation.nom_affiche`, `hub org regler --nom`), pas celui du tenant né à
  // l'inscription (13/12 : « La Maison de la Plomberie » s'affichait « guilhem.jacquet », et `veridian --org <nom>` ne la trouvait pas).
  const noms = tous.length
    ? await Promise.resolve()
        .then(() => db.organisation.findMany({ where: { tenantId: { in: tous.map((t) => t.id) } }, select: { tenantId: true, nomAffiche: true } }))
        .catch(() => [])
    : [];
  for (const t of tous) {
    const n = (noms ?? []).find((o) => o.tenantId === t.id)?.nomAffiche?.trim();
    if (n) t.nom = n;
  }
  const sans = ({ status: _s, ...e }: (typeof tous)[number]): Espace => e;
  const closes = await fermees(db, hubUserId, preuve);
  const close = (id: string) => closes.find((f) => f.tenantId === id);
  return {
    vivants: tous.filter((t) => t.status !== 'suspended' && t.status !== 'deleted' && !close(t.id)).map(sans),
    fermes: tous.filter((t) => t.status !== 'suspended' && t.status !== 'deleted').flatMap((t) => { const f = close(t.id); return f ? [{ ...sans(t), fournisseur: f.fournisseur, porte: f.porte }] : []; }),
    suspendus: tous.filter((t) => t.status === 'suspended').map(sans),
  };
}

export async function sessionPour(app: AppInscrite, qui: Appelant, deps: Deps = {}, tenantId?: string): Promise<SessionApp> {
  if (qui.service) {
    // Compte de service : sujet `service`, jamais d'email, espace = son organisation (docs/CONTRAT-CLI.md §4).
    const jetonService = await signerPourServiceApp({ audience: app.mcpUrl, compteId: qui.service.compteId, tenantId: qui.service.tenantId, clientId: qui.clientId, scope: qui.scope });
    const s = new SessionApp(app.mcpUrl, jetonService, deps.fetchImpl, deps.session);
    await s.ouvrir();
    return s;
  }
  const jeton = await signerPourApp({
    audience: app.mcpUrl,
    hubUserId: qui.hubUserId,
    email: qui.email,
    clientId: qui.clientId,
    clientName: qui.clientName,
    scope: qui.scope,
    tenantId,
    orgRole: deps.orgRole,
    tour: qui.tour,
  });
  const s = new SessionApp(app.mcpUrl, jeton, deps.fetchImpl, deps.session);
  await s.ouvrir();
  return s;
}

/**
 * Ouvre une session ; si l'app ne connaît pas encore ce compte, le Hub le crée par son chemin de
 * provisionnement habituel, oublie l'échec, et réessaie une fois.
 */
export async function sessionOuCreation(app: AppInscrite, qui: Appelant, deps: Deps = {}, tenantId?: string): Promise<SessionOutils> {
  if (app.externe) return sessionExterne(deps.db as never, qui, app.appKey, deps.connecteur);
  // Un compte de service n'est jamais créé à la volée chez une app : pas de provisionnement pour un sujet non humain.
  if (qui.service) return sessionPour(app, qui, deps, tenantId);
  try {
    return await sessionPour(app, qui, deps, tenantId);
  } catch (err) {
    if (!(err instanceof CompteAbsent)) throw err;
    const provisionneurs = deps.provisionneurs ?? (await (await import('./provisionneurs')).provisionneursParDefaut());
    const creer = provisionneurs[app.appKey];
    if (!creer) throw new AppInjoignable(`aucun compte ${app.label} pour ce compte Veridian : l'ouvrir une fois depuis l'espace Veridian`);
    if (!(await creer(qui))) throw new AppInjoignable(`création du compte ${app.label} impossible pour l'instant`);
    oublierUtilisateur(qui.hubUserId, app.appKey);
    return sessionPour(app, qui, deps, tenantId);
  }
}

function versOutil({ appKey: app, label, externe }: AppInscrite, o: OutilApp): Outil {
  const description = (o.description ?? o.title ?? '').split('\n')[0].slice(0, 300);
  return { nom: `${app}.${o.name}`, app, local: o.name, description, inputSchema: o.inputSchema ?? { type: 'object' }, annotations: o.annotations, ...(externe ? { externe: label } : {}) };
}

/** Un service extérieur lent ne ralentit pas la porte : ce délai passé, il est dit injoignable, et le reste de son travail finit sans nous. */
const DELAI_EXTERNE_MS = 8_000;
const enVol = new Map<string, Promise<Outil[]>>();

async function lireOutils(app: AppInscrite, qui: Appelant, deps: Deps): Promise<Outil[]> {
  const s = await sessionOuCreation(app, qui, deps);
  return (await s.outils()).filter((o) => typeof o?.name === 'string').map((o) => versOutil(app, o));
}
/** Une seule lecture à la fois par service et par personne, bornée. */
async function lireExterne(app: AppInscrite, qui: Appelant, deps: Deps): Promise<Outil[]> {
  const k = cle(app.appKey, qui.hubUserId);
  const p = enVol.get(k) ?? lireOutils(app, qui, deps).finally(() => enVol.delete(k));
  enVol.set(k, p);
  let t: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([p, new Promise<never>((_ok, ko) => { t = setTimeout(() => ko(new AppInjoignable(`${app.label} ne répond pas à temps`)), deps.delaiExterneMs ?? DELAI_EXTERNE_MS); })]);
  } finally {
    clearTimeout(t);
  }
}

export async function outilsApp(app: AppInscrite, qui: Appelant, deps: Deps = {}): Promise<Outil[]> {
  const k = cle(app.appKey, qui.hubUserId);
  const now = (deps.maintenant ?? Date.now)();
  const c = cacheOutils.get(k);
  if (c && now - c.a < TTL_OUTILS_MS) return c.outils as Outil[];
  const e = cacheEchecs.get(k);
  if (e && now - e.a < (app.externe ? TTL_OUTILS_MS : TTL_ECHEC_MS)) throw new AppInjoignable(e.raison);
  try {
    const outils = await (app.externe ? lireExterne : lireOutils)(app, qui, deps);
    cacheOutils.set(k, { a: now, outils });
    cacheEchecs.delete(k);
    return outils;
  } catch (err) {
    const raison = err instanceof AppInjoignable ? err.message : 'erreur';
    cacheEchecs.set(k, { a: now, raison });
    throw err instanceof AppInjoignable ? err : new AppInjoignable(raison);
  }
}

export type Catalogue = { outils: Outil[]; apps: AppInscrite[]; injoignables: { app: string; raison: string }[] };

export async function catalogue(db: Db, qui: Appelant, outilsHub: Outil[], deps: Deps = {}): Promise<Catalogue> {
  if (qui.service) {
    // Compte de service : seulement les apps de ses portées, aucun outil du Hub, aucun service extérieur (ils sont à une personne).
    const cles = Array.from(new Set(qui.service.scopes.map((p) => p.split(':')[2]).filter((k): k is string => Boolean(k))));
    const reg = cles.length ? await db.mcpApp.findMany({ where: { enabled: true, appKey: { in: cles } }, orderBy: { appKey: 'asc' } }) : [];
    const apps: AppInscrite[] = reg.map((a) => ({ appKey: a.appKey, label: a.label, mcpUrl: a.mcpUrl }));
    const res = await Promise.allSettled(apps.map((a) => outilsApp(a, qui, { ...deps, db })));
    const outils: Outil[] = [];
    const injoignables: Catalogue['injoignables'] = [];
    res.forEach((r, i) => {
      if (r.status === 'fulfilled') outils.push(...r.value);
      else injoignables.push({ app: apps[i].appKey, raison: r.reason instanceof Error ? r.reason.message : 'erreur' });
    });
    return { outils, apps, injoignables };
  }
  const siennes = await appsDe(db, qui.hubUserId, qui.preuve);
  const services = await servicesDe(db as never, qui, () => tousEspaces(db, qui.hubUserId, qui.preuve)).catch((err) => (console.error('[mcp] services extérieurs', err instanceof Error ? err.message.slice(0, 120) : 'erreur'), []));
  // Une de nos apps garde son nom : un service extérieur ne la remplace jamais.
  const apps: AppInscrite[] = [...siennes, ...services.filter((s) => !siennes.some((a) => a.appKey === s.appKey))];
  const res = await Promise.allSettled(apps.map((a) => outilsApp(a, qui, { ...deps, db })));
  const outils = [...outilsHub];
  const injoignables: Catalogue['injoignables'] = [];
  res.forEach((r, i) => {
    if (r.status === 'fulfilled') outils.push(...r.value);
    else injoignables.push({ app: apps[i].appKey, raison: r.reason instanceof Error ? r.reason.message : 'erreur' });
  });
  return { outils, apps, injoignables };
}

const VIDES = new Set(['de', 'du', 'la', 'le', 'les', 'des', 'un', 'une', 'et', 'ou', 'pour', 'mes', 'mon', 'ma', 'a', 'à', 'en', 'sur', 'the', 'of', 'to', 'a', 'my', 'and']);

function mots(t: string): string[] {
  return t
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((m) => m.length > 1 && !VIDES.has(m));
}

/**
 * Le besoin arrive souvent en français, les outils des apps (Twenty, Rybbit) sont nommés en anglais : « lister les sociétés » ne
 * trouvait pas find_many_companies mais update_many_devis_liste (mesuré le 06/12 avec le compte de démonstration ChatGPT, cas 3 des
 * relecteurs). Chaque mot français courant ajoute ses équivalents anglais ; le mot d'origine reste cherché.
 */
const SYNONYMES: Record<string, string[]> = {
  lister: ['find', 'list'], liste: ['find', 'list'], listes: ['find', 'list'], voir: ['find', 'get'], afficher: ['find', 'get'],
  lire: ['find', 'get'], trouver: ['find', 'search'], chercher: ['find', 'search'], rechercher: ['find', 'search'],
  creer: ['create'], ajouter: ['create', 'add'], nouveau: ['create'], nouvelle: ['create'],
  modifier: ['update'], changer: ['update'], mettre: ['update'], supprimer: ['delete'], effacer: ['delete'],
  societe: ['company', 'companies'], societes: ['company', 'companies'], entreprise: ['company', 'companies'], entreprises: ['company', 'companies'],
  contact: ['person', 'people'], contacts: ['person', 'people'], personne: ['person', 'people'], personnes: ['person', 'people'],
  opportunite: ['opportunity', 'opportunities'], opportunites: ['opportunity', 'opportunities'], affaire: ['opportunity'], affaires: ['opportunity'],
  tache: ['task', 'tasks'], taches: ['task', 'tasks'], visite: ['visit', 'pageview', 'sessions'], visites: ['visit', 'pageview', 'sessions'],
  sites: ['site', 'sites'], statistiques: ['stats', 'overview'], evenement: ['event'], evenements: ['event', 'events'],
};

/** Chaque mot du besoin et ses équivalents forment un groupe, qui ne compte qu'une fois : « liste » ne pèse pas trois fois. */
function groupes(q: string[]): string[][] {
  return q.map((m) => [m, ...(SYNONYMES[m] ?? [])]);
}

/** Recherche par mots (nom pèse plus que description). Sans besoin : les premiers outils de chaque app. */
export function chercher(outils: Outil[], besoin: string, app?: string, max = 10): Outil[] {
  const pool = app ? outils.filter((o) => o.app === app) : outils;
  const q = groupes(mots(besoin));
  if (q.length === 0) return pool.slice(0, max);
  const racine = (m: string) => (m.length > 4 ? m.slice(0, m.length - 1) : m);
  const notes = pool.map((o) => {
    const nom = mots(o.nom.replace(/[._]/g, ' ')).join(' ');
    const desc = mots(o.description).join(' ');
    let n = 0;
    for (const g of q) {
      if (g.some((m) => nom.includes(racine(m)))) n += 3;
      if (g.some((m) => desc.includes(racine(m)))) n += 1;
    }
    return { o, n };
  });
  return notes
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n)
    .slice(0, max)
    .map((x) => x.o);
}

/** Espace d'un compte de service : son organisation si elle est vivante. Le rôle est `service`, jamais propriétaire. */
async function espacesDuService(db: DbEspaces, compteId: string): Promise<{ vivants: Espace[]; suspendus: Espace[]; fermes: (Espace & Pick<Fermee, 'fournisseur' | 'porte'>)[] }> {
  const vide = { vivants: [], suspendus: [], fermes: [] };
  const compte = await db.oauthServiceAccount.findUnique({ where: { id: compteId } });
  if (!compte || compte.revokedAt || !compte.tenantId) return vide;
  const t = await db.tenant.findFirst({ where: { id: compte.tenantId, deletedAt: null }, select: { id: true, name: true, slug: true, status: true } });
  if (!t || t.status === 'deleted') return vide;
  const espace: Espace = { id: t.id, nom: t.name, slug: t.slug, role: 'service' };
  if (t.status === 'suspended') return { ...vide, suspendus: [espace] };
  return { ...vide, vivants: [espace] };
}
