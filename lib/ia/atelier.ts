/**
 * Le Hub et l'atelier (moteur `claude-code-abonnement`, docs/MON-IA.md). Les deux sens sont signés avec la clé de
 * l'atelier du tenant (HMAC sur `${ts}.${corps}`, en-tête X-Veridian-Atelier-Signature), dérivée du secret maître
 * ATELIER_SECRET que seul le Hub détient : `cleAtelier`. L'atelier n'a que sa clé ; le Hub reste le seul à joindre les apps.
 */
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { adresseAuCatalogue, coupeDans, oublierCacheAteliers, suffixeAtelier } from './atelier-dispatch';

export const MOTEUR_ABONNEMENT = 'claude-code-abonnement';
export const FOURNISSEUR_ABONNEMENT = 'claude-abonnement';

export { suffixeAtelier };

/** L'atelier statique d'avant la bascule (`local.ateliers` du job, fichier rendu par Nomad), relu à chaque appel. */
function adresseDuFichier(tenantId: string, env: NodeJS.ProcessEnv): string | undefined {
  if (!env.ATELIER_PAR_TENANT_FICHIER) return undefined;
  const service = `hub-atelier-${suffixeAtelier(tenantId)}`;
  try {
    const ligne = readFileSync(env.ATELIER_PAR_TENANT_FICHIER, 'utf8').split('\n').map((l) => l.trim().split(/\s+/)).find((l) => l[0] === service);
    return ligne?.[1] || undefined;
  } catch {
    return undefined; // fichier pas encore rendu
  }
}

/**
 * L'atelier du tenant (un atelier par tenant, jamais celui d'un autre) : d'abord le catalogue de Nomad (ateliers nés d'un
 * clic « Connecter Claude », VER-278, cache 30 s), puis le fichier rendu par le job en repli (les ateliers statiques d'avant
 * la bascule restent servis). Un tenant sans atelier n'en a aucun.
 */
export async function adresseAtelierDuTenant(tenantId: string, env: NodeJS.ProcessEnv = process.env, o: { frais?: boolean } = {}): Promise<string | undefined> {
  return (await adresseAuCatalogue(tenantId, env, o)) ?? adresseDuFichier(tenantId, env);
}

/**
 * Clé de l'atelier d'un tenant (chasse sécu, 30/11) : `sha256("<maître>:<t8>")` en hexadécimal. Un atelier compromis ne signe
 * plus que pour son tenant. Les gabarits Nomad la calculent pareil : `{{ printf "%s:%s" .Value <t8> | sha256Hex }}`.
 */
export function cleAtelier(maitre: string, tenantId: string): string {
  return createHash('sha256').update(`${maitre}:${suffixeAtelier(tenantId)}`).digest('hex');
}

/**
 * Passage à la clé par tenant : jusqu'à cette échéance, un atelier encore au secret maître est accepté (et journalisé), le
 * temps que les gabarits des ateliers suivent. Après, plus jamais : la fenêtre se ferme seule.
 */
export const ECHEANCE_CLE_COMMUNE = Date.parse('2026-12-01T12:00:00Z');
const cleCommuneAcceptee = (maintenant: number) => maintenant < ECHEANCE_CLE_COMMUNE;

async function config(env: NodeJS.ProcessEnv = process.env, tenantId?: string) {
  // Un « absent » gardé 5 s en cache ne suffit pas à conclure : l'autre copie du Hub a pu voir l'atelier naître entre-temps
  // et l'écran demande alors la connexion ici (30/11, cas 63 rouge 1 fois sur 4 : la connexion n'est jamais partie). On relit
  // le catalogue sans cache avant de dire « pas d'atelier ».
  const lue = tenantId ? ((await adresseAtelierDuTenant(tenantId, env)) ?? (await adresseAtelierDuTenant(tenantId, env, { frais: true }))) : undefined;
  const url = lue?.replace(/\/+$/, '');
  const maitre = env.ATELIER_SECRET ?? '';
  return url && tenantId && maitre.length >= 32 ? { url, secret: cleAtelier(maitre, tenantId), maitre } : null;
}

/** Le tenant a-t-il un atelier joignable (né, secret posé) ? */
export const atelierConfigure = async (tenantId: string | null | undefined, env?: NodeJS.ProcessEnv): Promise<boolean> => (tenantId ? (await config(env, tenantId)) !== null : false);

/**
 * « Ouvert » pour un tenant (VER-278, Robert 29/11) : un atelier né et vivant, plus aucune liste à la main. Le seul geste de
 * notre part qui reste est un coupe-circuit (`hub ia atelier fermer`, `metadata.ia_atelier.coupe`).
 */
type DbTenants = { tenant: { findUnique: (a: never) => Promise<{ metadata: unknown } | null>; findMany: (a: never) => Promise<{ id: string; metadata: unknown }[]> } };

export async function atelierOuvertPourTenant(db: DbTenants, tenantId: string, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { metadata: true } } as never);
  if (!t || coupeDans(t.metadata)) return false;
  return atelierConfigure(tenantId, env);
}

/** Le premier espace du compte (dans l'ordre donné : les siens d'abord) dont l'atelier est ouvert, ou null. */
export async function premierEspaceOuvert(db: DbTenants, ids: string[], env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  for (const id of ids) if (await atelierOuvertPourTenant(db, id, env)) return id;
  return null;
}

/** Le premier espace possédé par le compte où l'atelier est ouvert (compatibilité : les routes passent par espacesDe). */
export async function tenantOuvertDuCompte(db: DbTenants, hubUserId: string, env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const lignes = await db.tenant.findMany({ where: { userId: hubUserId, deletedAt: null }, select: { id: true, metadata: true } } as never);
  return premierEspaceOuvert(db, lignes.map((l) => l.id), env);
}

// ── Cadre (c) de Robert : chaque tour vient d'une action de l'utilisateur ──

/** Durée de vie d'une intention : 60 s. */
export const INTENTION_DUREE_S = 60;
const cleIntention = (secret: string) => createHmac('sha256', secret).update('veridian-atelier-intention-v1').digest();

/**
 * Le jeton d'intention d'un tour (copie exacte de `signerIntention`, atelier/regles.mjs ; un test croise les deux) : lié à
 * l'utilisateur, à l'espace et à la session, 60 s, jti unique. L'atelier refuse `/tour` sans lui. Il n'est émis que par
 * `appelerAtelier('/tour', …)`, dont les seuls points d'appel (des requêtes d'utilisateur) sont listés par
 * `__tests__/contrat/atelier-initiative.test.ts`.
 */
export function jetonIntention(secret: string, t: { hubUserId: string; tenantId: string; sessionId: string }, maintenant = Date.now(), jti: string = randomUUID()): string {
  const emis = Math.floor(maintenant / 1000);
  const charge = Buffer.from(
    JSON.stringify({ v: 1, initiative: 'utilisateur', hub_user_id: t.hubUserId, tenant_id: t.tenantId, session_id: t.sessionId, emis, exp: emis + INTENTION_DUREE_S, jti }),
  ).toString('base64url');
  return `${charge}.${createHmac('sha256', cleIntention(secret)).update(charge).digest('base64url')}`;
}

export async function appelerAtelier(
  chemin: string,
  corps: object,
  opts: { env?: NodeJS.ProcessEnv; signal?: AbortSignal; tenantId?: string } = {},
): Promise<Response> {
  const c = await config(opts.env, opts.tenantId);
  if (!c) throw new Error('atelier_non_configure');
  // L'espace voyage dans chaque appel signé : un atelier dispatché refuse ce qui n'est pas pour son tenant.
  const charge: Record<string, unknown> = { ...corps, tenantId: opts.tenantId };
  if ((corps as { tenantId?: unknown }).tenantId !== undefined && (corps as { tenantId?: unknown }).tenantId !== opts.tenantId) throw new Error('atelier_tenant_incoherent');
  if (chemin === '/tour' || chemin.startsWith('/tour/')) {
    const t = corps as { hubUserId?: unknown; sessionId?: unknown };
    if (typeof t.hubUserId !== 'string' || typeof t.sessionId !== 'string' || !opts.tenantId) throw new Error('atelier_tour_incomplet');
    charge.intention = jetonIntention(c.secret, { hubUserId: t.hubUserId, tenantId: opts.tenantId, sessionId: t.sessionId });
  }
  const envoyer = (cle: string, avecIntention: Record<string, unknown>) => {
    const brut = JSON.stringify(avecIntention);
    const ts = String(Date.now());
    const sig = createHmac('sha256', cle).update(`${ts}.${brut}`).digest('hex');
    return fetch(`${c.url}${chemin}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Veridian-Timestamp': ts, 'X-Veridian-Atelier-Signature': sig },
      body: brut,
      signal: opts.signal ?? AbortSignal.timeout(180_000),
    });
  };
  const r = await envoyer(c.secret, charge);
  // Atelier encore au secret maître (gabarit pas encore suivi) : une seconde tentative, jusqu'à l'échéance seulement.
  if (r.status !== 401 || !cleCommuneAcceptee(Date.now())) return r;
  console.warn(JSON.stringify({ tag: '[ia][atelier] cle_commune', sens: 'vers_atelier', t8: suffixeAtelier(opts.tenantId ?? '') }));
  const ancienne = { ...charge };
  if (chemin === '/tour' || chemin.startsWith('/tour/')) {
    const t = corps as { hubUserId: string; sessionId: string };
    ancienne.intention = jetonIntention(c.maitre, { hubUserId: t.hubUserId, tenantId: opts.tenantId!, sessionId: t.sessionId });
  }
  return envoyer(c.maitre, ancienne);
}

/** L'appel vient-il de l'atelier ? Signature valide et horodatage à moins de 5 minutes. */
export function vientDeLAtelier(headers: Headers, brut: string, env: NodeJS.ProcessEnv = process.env, maintenant = Date.now()): boolean {
  // La clé du tenant annoncé dans le corps signé : un atelier ne signe que pour le sien (chasse sécu, 30/11).
  const maitre = env.ATELIER_SECRET ?? '';
  const ts = headers.get('x-veridian-timestamp') ?? '';
  const sig = (headers.get('x-veridian-atelier-signature') ?? '').toLowerCase();
  if (maitre.length < 32 || !/^\d{10,16}$/.test(ts) || !/^[0-9a-f]{64}$/.test(sig)) return false;
  const tsMs = ts.length <= 10 ? Number(ts) * 1000 : Number(ts);
  if (Math.abs(maintenant - tsMs) > 5 * 60_000) return false;
  let tenantId: unknown;
  try {
    tenantId = (JSON.parse(brut) as { tenantId?: unknown } | null)?.tenantId;
  } catch {
    return false;
  }
  if (typeof tenantId !== 'string' || suffixeAtelier(tenantId).length !== 8) return false;
  const signeAvec = (cle: string) => {
    const attendu = Buffer.from(createHmac('sha256', cle).update(`${ts}.${brut}`).digest('hex'));
    const recu = Buffer.from(sig);
    return attendu.length === recu.length && timingSafeEqual(attendu, recu);
  };
  if (signeAvec(cleAtelier(maitre, tenantId))) return true;
  if (cleCommuneAcceptee(maintenant) && signeAvec(maitre)) {
    console.warn(JSON.stringify({ tag: '[ia][atelier] cle_commune', sens: 'vers_hub', t8: suffixeAtelier(tenantId) }));
    return true;
  }
  return false;
}

/**
 * Fermer l'atelier du tenant (contrat infra, 29/11) : le Hub n'a pas le droit d'arrêter un job, il le demande à l'atelier
 * (`POST /fermer`, signé), qui sort en 0 (job « dead »). Rend vrai si l'atelier a confirmé. Un nouveau clic « Connecter
 * Claude » en fera naître un autre.
 */
export async function fermerAtelier(tenantId: string, deps: { env?: NodeJS.ProcessEnv } = {}): Promise<boolean> {
  const r = await appelerAtelier('/fermer', { nonce: randomUUID() }, { env: deps.env, tenantId, signal: AbortSignal.timeout(15_000) }).catch(() => null);
  oublierCacheAteliers(suffixeAtelier(tenantId));
  return Boolean(r?.ok);
}
