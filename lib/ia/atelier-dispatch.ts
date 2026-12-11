/**
 * L'atelier d'un tenant naît du clic « Connecter Claude » de l'utilisateur (VER-278, docs/MON-IA.md « Ouverture ») : le Hub
 * dispatche le job paramétré de l'infra par l'API HTTP de Nomad. Contrat figé de l'infra (29/11) :
 *   - job `ATELIER_JOB` (défaut `hub-atelier`), namespace `ATELIER_NAMESPACE` (défaut `ateliers`) ;
 *   - droit : la Workload Identity de la tâche du Hub (`identity { env = true }` : NOMAD_TOKEN), aucun jeton rangé ; chemin :
 *     NOMAD_ADDR s'il est posé (essais), sinon la Task API de Nomad, le socket `${NOMAD_SECRETS_DIR}/api.sock` (Nomad ne pose
 *     pas NOMAD_ADDR dans une tâche docker). Ni jeton ni chemin : 503, aucun dispatch ;
 *   - `POST /v1/job/<job>/dispatch?namespace=<ns>`, { Meta: { tenant: <8 hex>, image_tag: HUB_IMAGE_TAG, quota_mo: <Mio> } }
 *     (quota du dossier, `plafondAtelierMo` du plan, figé pour la vie de l'atelier) ;
 *   - unicité : avant de dispatcher, `GET /v1/jobs?namespace=<ns>&prefix=<job>/dispatch-` ; un job `pending` ou `running`
 *     dont `Meta.tenant` est ce tenant = déjà en naissance ou né, jamais redispatché ;
 *   - adresse d'un atelier né : `GET /v1/service/hub-atelier-<t8>?namespace=<ns>` (cache 30 s).
 * Le Hub n'arrête jamais un job (il n'en a pas le droit) : il demande à l'atelier de se fermer (`fermerAtelier`).
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';

import { quotaDuTenantMo } from './atelier-plafond';

/** Le suffixe d'atelier d'un tenant : 8 premiers caractères hexadécimaux de son identifiant (service hub-atelier-<t8>). */
export const suffixeAtelier = (tenantId: string): string => tenantId.toLowerCase().replace(/[^0-9a-f]/g, '').slice(0, 8);

/** Les UUID qui commencent par ces 8 chiffres hexadécimaux : un intervalle, la seule forme qu'une colonne UUID accepte. */
export const intervalleDuSuffixe = (t8: string) => ({ gte: `${t8}-0000-0000-0000-000000000000`, lte: `${t8}-ffff-ffff-ffff-ffffffffffff` });

export const jobAtelier = (env: NodeJS.ProcessEnv = process.env) => env.ATELIER_JOB || 'hub-atelier';
export const namespaceAtelier = (env: NodeJS.ProcessEnv = process.env) => env.ATELIER_NAMESPACE || 'ateliers';
/** Le socket de la Task API de Nomad, s'il existe dans cette tâche. */
const socketNomad = (env: NodeJS.ProcessEnv): string | null => {
  if (!env.NOMAD_SECRETS_DIR) return null;
  const s = path.join(env.NOMAD_SECRETS_DIR, 'api.sock');
  return existsSync(s) ? s : null;
};
/** Nomad joignable par le Hub : le jeton de la Workload Identity, et NOMAD_ADDR ou le socket de la Task API. */
export const nomadConfigure = (env: NodeJS.ProcessEnv = process.env) => Boolean(env.NOMAD_TOKEN && (env.NOMAD_ADDR || socketNomad(env)));

/**
 * Plafond de sécurité global (capacité de rise), jamais un frein par client : ATELIERS_MAX ateliers vivants (pending ou
 * running) au plus, 100 par défaut. Au-delà, refus 503 `capacite_ateliers` et l'infra est prévenue par le journal.
 */
export function plafondAteliers(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number.parseInt(env.ATELIERS_MAX ?? '', 10);
  return Number.isInteger(n) && n >= 0 ? n : 100;
}

class NomadErreur extends Error {
  constructor(readonly statut: number, message: string) {
    super(message);
  }
}

async function nomad<T>(methode: 'GET' | 'POST', chemin: string, env: NodeJS.ProcessEnv, corps?: object): Promise<T> {
  const jeton = env.NOMAD_TOKEN ?? '';
  const socket = env.NOMAD_ADDR ? null : socketNomad(env);
  if (!jeton || (!env.NOMAD_ADDR && !socket)) throw new NomadErreur(0, 'nomad_non_configure');
  const sep = chemin.includes('?') ? '&' : '?';
  const complet = `${chemin}${sep}namespace=${encodeURIComponent(namespaceAtelier(env))}`;
  const brut = corps ? JSON.stringify(corps) : undefined;
  const headers: Record<string, string> = { 'X-Nomad-Token': jeton, ...(brut ? { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(brut)) } : {}) };
  const { statut, texte } = await new Promise<{ statut: number; texte: string }>((resolve, reject) => {
    const fin = (r: http.IncomingMessage) => {
      let t = '';
      r.setEncoding('utf8');
      r.on('data', (d: string) => (t += d));
      r.on('end', () => resolve({ statut: r.statusCode ?? 0, texte: t }));
      r.on('error', reject);
    };
    let req: http.ClientRequest;
    if (socket) {
      req = http.request({ socketPath: socket, path: complet, method: methode, headers: { ...headers, Host: 'localhost' } }, fin);
    } else {
      const u = new URL(complet, `${env.NOMAD_ADDR!.replace(/\/+$/, '')}/`);
      req = (u.protocol === 'https:' ? https : http).request(u, { method: methode, headers }, fin);
    }
    req.setTimeout(5_000, () => req.destroy(new Error('delai')));
    req.on('error', reject);
    req.end(brut);
  }).catch((e: unknown) => {
    throw new NomadErreur(0, e instanceof Error ? e.message || e.name : 'injoignable');
  });
  if (statut === 404) throw new NomadErreur(404, 'introuvable');
  if (statut < 200 || statut >= 300) throw new NomadErreur(statut, `http_${statut}`);
  try {
    return JSON.parse(texte) as T;
  } catch {
    throw new NomadErreur(statut, 'reponse_illisible');
  }
}

type Inscription = { ServiceName?: string; Address?: string; Port?: number; ModifyIndex?: number; JobID?: string };

// Cache de 30 s des adresses trouvées (contrat infra) ; une absence n'est retenue que 5 s, pour qu'un atelier qui vient de
// naître se voie vite. `frais` contourne le cache (parcours « Connecter Claude »).
const cache = new Map<string, { adresse: string | null; jusqua: number }>();
export const oublierCacheAteliers = (t8?: string) => (t8 ? cache.delete(t8) : cache.clear());

/**
 * L'adresse de l'atelier du tenant au catalogue de Nomad, ou undefined (absent, jeton absent, Nomad injoignable). Jamais
 * celle d'un autre tenant : le nom du service est dérivé du tenant, et l'inscription doit le porter.
 */
export async function adresseAuCatalogue(tenantId: string, env: NodeJS.ProcessEnv = process.env, o: { frais?: boolean; maintenant?: number } = {}): Promise<string | undefined> {
  const t8 = suffixeAtelier(tenantId);
  if (t8.length !== 8 || !nomadConfigure(env)) return undefined;
  const maintenant = o.maintenant ?? Date.now();
  const vu = cache.get(t8);
  if (!o.frais && vu && vu.jusqua > maintenant) return vu.adresse ?? undefined;
  const service = `hub-atelier-${t8}`;
  let adresse: string | null = null;
  try {
    const lignes = await nomad<Inscription[]>('GET', `/v1/service/${service}`, env);
    const bonne = (Array.isArray(lignes) ? lignes : [])
      .filter((l) => l.ServiceName === service && typeof l.Address === 'string' && /^[0-9a-zA-Z.:-]+$/.test(l.Address) && Number.isInteger(l.Port) && (l.Port ?? 0) > 0)
      .sort((a, b) => (b.ModifyIndex ?? 0) - (a.ModifyIndex ?? 0))[0];
    adresse = bonne ? `http://${bonne.Address!.includes(':') ? `[${bonne.Address}]` : bonne.Address}:${bonne.Port}` : null;
  } catch (e) {
    if (!(e instanceof NomadErreur && e.statut === 404)) {
      console.warn(JSON.stringify({ tag: '[ia][atelier] catalogue', t8, cause: e instanceof Error ? e.message : 'erreur' }));
      return vu?.adresse ?? undefined; // Nomad injoignable : la dernière adresse connue, rien de neuf retenu
    }
  }
  cache.set(t8, { adresse, jusqua: maintenant + (adresse ? 30_000 : 5_000) });
  return adresse ?? undefined;
}

type Db = { tenant: { findUnique: (a: never) => Promise<{ id: string; deletedAt: Date | null; metadata: unknown; notifusePlan?: string | null; prospectionPlan?: string | null } | null>; count: (a: never) => Promise<number> } };

/** Coupé par un admin (`hub ia atelier fermer`) : le seul geste de notre part qui reste, un coupe-circuit, jamais une liste. */
export const coupeDans = (metadata: unknown): boolean => (metadata as { ia_atelier?: { coupe?: unknown } } | null)?.ia_atelier?.coupe === true;

type Enfant = { ID?: string; ParentID?: string; Status?: string; Meta?: Record<string, string> | null };
const vivant = (e: Enfant) => e.Status === 'pending' || e.Status === 'running';

/** Les ateliers dispatchés que Nomad garde encore (vivants ou finis, pas encore ramassés), méta comprise. */
async function enfants(env: NodeJS.ProcessEnv): Promise<Enfant[]> {
  const job = jobAtelier(env);
  const l = await nomad<Enfant[]>('GET', `/v1/jobs?prefix=${encodeURIComponent(`${job}/dispatch-`)}&meta=true`, env);
  return (Array.isArray(l) ? l : []).filter((e) => e.ParentID === job && typeof e.ID === 'string');
}

export type ResultatConnexion =
  | { ok: true; etat: 'ne'; adresse: string }
  | { ok: true; etat: 'naissance'; job: string; dispatche: boolean }
  | { ok: false; statut: number; code: string };

/**
 * Crée l'atelier du tenant s'il n'existe pas (contrôles d'accès faits par la route). Rend l'état : né (adresse au
 * catalogue ou fichier rendu), en naissance (job vivant à sa méta), ou un refus. Ne dispatche que si aucun des deux.
 */
export async function connecterAtelier(
  db: Db,
  tenantId: string,
  adresseConnue: (tenantId: string) => Promise<string | undefined>,
  deps: { env?: NodeJS.ProcessEnv } = {},
): Promise<ResultatConnexion> {
  const env = deps.env ?? process.env;
  const t8 = suffixeAtelier(tenantId);
  if (t8.length !== 8) return { ok: false, statut: 400, code: 'tenant_invalide' };
  const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { id: true, deletedAt: true, metadata: true, notifusePlan: true, prospectionPlan: true } } as never);
  if (!t || t.deletedAt) return { ok: false, statut: 404, code: 'tenant_inconnu' };
  if (coupeDans(t.metadata)) return { ok: false, statut: 403, code: 'atelier_coupe' };
  // Deux tenants vivants au même suffixe partageraient un atelier : jamais (2^32, mais on le mesure au lieu de le parier).
  // La colonne est un UUID : Prisma n'y offre pas `startsWith` (500 en prod le 30/11, PrismaClientValidationError) ; les UUID
  // d'un même préfixe forment un intervalle.
  if ((await db.tenant.count({ where: { id: intervalleDuSuffixe(t8), deletedAt: null } } as never)) > 1) {
    console.error(JSON.stringify({ tag: '[ia][atelier] suffixe_partage', t8 }));
    return { ok: false, statut: 409, code: 'suffixe_partage' };
  }

  const adresse = await adresseConnue(tenantId);
  if (adresse) return { ok: true, etat: 'ne', adresse };
  if (!nomadConfigure(env)) return { ok: false, statut: 503, code: 'nomad_non_configure' };
  const imageTag = env.HUB_IMAGE_TAG ?? '';
  if (!/^[A-Za-z0-9_.-]{1,128}$/.test(imageTag)) return { ok: false, statut: 503, code: 'image_inconnue' };

  const job = jobAtelier(env);
  try {
    const tous = await enfants(env);
    const siens = tous.filter((e) => e.Meta?.tenant === t8);
    const deja = siens.find(vivant);
    if (deja) return { ok: true, etat: 'naissance', job: deja.ID!, dispatche: false };
    const vivants = tous.filter(vivant).length;
    if (vivants >= plafondAteliers(env)) {
      console.error(JSON.stringify({ tag: '[ia][atelier] capacite_ateliers', vivants, plafond: plafondAteliers(env) }));
      return { ok: false, statut: 503, code: 'capacite_ateliers' };
    }
    // Deux clics simultanés lisent la même liste : même jeton d'idempotence, Nomad n'en fait naître qu'un. Le jeton change
    // dès que la liste du tenant change (un atelier fini, encore gardé par Nomad, n'est jamais rendu à la place d'un neuf).
    const graine = siens.map((e) => e.ID).sort().join(',') || 'premier';
    const IdempotencyToken = `atelier-${t8}-${createHash('sha256').update(graine).digest('hex').slice(0, 16)}`;
    const r = await nomad<{ DispatchedJobID?: string }>('POST', `/v1/job/${encodeURIComponent(job)}/dispatch`, env, { Meta: { tenant: t8, image_tag: imageTag, quota_mo: String(quotaDuTenantMo(t)) }, IdempotencyToken });
    if (typeof r.DispatchedJobID !== 'string' || !r.DispatchedJobID.startsWith(`${job}/dispatch-`)) return { ok: false, statut: 502, code: 'dispatch_illisible' };
    oublierCacheAteliers(t8);
    console.log(JSON.stringify({ tag: '[ia][atelier] dispatch', t8, job: r.DispatchedJobID }));
    return { ok: true, etat: 'naissance', job: r.DispatchedJobID, dispatche: true };
  } catch (e) {
    const cause = e instanceof Error ? e.message : 'erreur';
    console.error(JSON.stringify({ tag: '[ia][atelier] nomad', t8, cause }));
    return { ok: false, statut: 503, code: e instanceof NomadErreur && (e.statut === 401 || e.statut === 403) ? 'nomad_refuse' : 'nomad_injoignable' };
  }
}

/** L'état sans rien créer (lecture de l'écran) : né, en naissance (job vivant à sa méta), coupé, ou rien. */
export async function etatAtelier(
  db: Pick<Db, 'tenant'>,
  tenantId: string,
  adresseConnue: (tenantId: string) => Promise<string | undefined>,
  env: NodeJS.ProcessEnv = process.env,
): Promise<'ne' | 'naissance' | 'rien' | 'coupe'> {
  const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { id: true, deletedAt: true, metadata: true } } as never);
  if (!t || t.deletedAt) return 'rien';
  if (coupeDans(t.metadata)) return 'coupe';
  if (await adresseConnue(tenantId)) return 'ne';
  if (!nomadConfigure(env)) return 'rien';
  const t8 = suffixeAtelier(tenantId);
  const l = await enfants(env).catch(() => [] as Enfant[]);
  return l.some((e) => vivant(e) && e.Meta?.tenant === t8) ? 'naissance' : 'rien';
}
