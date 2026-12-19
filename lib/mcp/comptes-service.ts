/**
 * Comptes de service (VER-283, docs/CONTRAT-CLI.md §6) : grant client_credentials, secret vérifié en temps constant,
 * jeton `mcps_` d'une heure, portées déclarées par app. Un compte d'organisation ne voit que son organisation ; un compte
 * plateforme (sans tenant) n'est créé que par l'administrateur de plateforme (la route le vérifie).
 */
import { randomUUID, timingSafeEqual } from 'node:crypto';

import type { PrismaClient } from '@prisma/client';

import { CLE_REGISTRE, SERVICE_TTL_S } from './config';
import { empreinte, jetonAleatoire } from './crypto';
import { OauthErreur, type Appelant } from './oauth';
import { PORTEE_SONDE } from './sonde';

type Db = Pick<PrismaClient, 'oauthServiceAccount' | 'oauthServiceToken' | 'mcpApp' | 'auditLog' | 'tenant'>;

/**
 * L'organisation d'un compte de service est-elle VIVANTE (présente, non supprimée, non suspendue) ? Un compte plateforme n'en a pas : oui.
 * 13/12 (faille mesurée par Analytics) : un compte d'organisation survivait à `hub delete-tenant` et l'échange émettait encore un JWT
 * dont `veridian_org` était un tenant supprimé. Défense à l'émission, sans compter sur les apps. Une lecture ratée : non.
 */
export async function organisationVivante(db: Pick<PrismaClient, 'tenant'>, tenantId: string | null): Promise<boolean> {
  if (tenantId === null) return true;
  try {
    const t = await db.tenant.findFirst({ where: { id: tenantId, deletedAt: null, status: { notIn: ['suspended', 'deleted'] } }, select: { id: true } });
    return t !== null;
  } catch {
    return false;
  }
}

export const PORTEE_APP = /^apps:(lecture|ecriture):([a-z0-9_-]{1,64})$/;
/** Portées du coffre clients (VER-284) : réservées à un compte d'organisation (veridian_org obligatoire au jeton). */
export const PORTEE_COFFRE = /^coffre:(lecture|ecriture|gestion)$/;
/** Envoi Gmail au nom d'une personne par le Hub (VER-296, Notifuse) : compte plateforme seulement. docs/CONTRAT-MAIL.md §4.1. */
export const PORTEE_MAIL_ENVOI = 'mail:envoi';
export const NOM_MAX = 80;
const MAX_PORTEES = 50;

/** Une portée par app, sous la forme `apps:lecture:<app>` ou `apps:ecriture:<app>`. Doublon ou forme inconnue : refus. */
export function portesValides(brut: unknown): string[] | null {
  if (!Array.isArray(brut) || brut.length === 0 || brut.length > MAX_PORTEES) return null;
  if (!brut.every((p) => typeof p === 'string' && (PORTEE_APP.test(p) || PORTEE_COFFRE.test(p) || p === PORTEE_SONDE || p === PORTEE_MAIL_ENVOI))) return null;
  const uniques = Array.from(new Set(brut as string[]));
  return uniques.length === brut.length ? uniques : null;
}

export const appDePortee = (portee: string): string | null => PORTEE_APP.exec(portee)?.[2] ?? null;

/** Portées d'une app donnée, parmi celles d'un compte. */
export const porteesPour = (portees: string[], app: string): string[] => portees.filter((p) => appDePortee(p) === app);

/** Compte d'organisation : seulement son organisation. Compte plateforme : aucun espace (il n'en a pas). */
export const espaceAutorise = (compte: { tenantId: string | null }, tenantId: string): boolean => compte.tenantId !== null && compte.tenantId === tenantId;

const nomPropre = (brut: unknown): string | null => {
  if (typeof brut !== 'string') return null;
  const n = brut.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, NOM_MAX);
  return n.length > 0 ? n : null;
};

/** Secrets comparés en temps constant (deux empreintes SHA-256 de même longueur). */
function egaux(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Crée un compte. `tenantId` null = plateforme. Le secret n'est rendu qu'ici, une fois. */
export async function creerCompte(
  db: Db,
  p: { tenantId: string | null; nom: unknown; scopes: unknown; creePar: string },
): Promise<{ id: string; client_id: string; client_secret: string; nom: string; scopes: string[] }> {
  const nom = nomPropre(p.nom);
  if (!nom) throw new OauthErreur('invalid_request', 'nom requis (80 caractères au plus)');
  const scopes = portesValides(p.scopes);
  if (!scopes) throw new OauthErreur('invalid_scope', 'portées : apps:lecture:<app> ou apps:ecriture:<app>, sans doublon');
  for (const s of scopes) {
    // Sonde : plateforme seulement, et aucune app à vérifier (docs/CONTRAT-CLI.md, « Comptes de sonde »).
    if (s === PORTEE_SONDE) {
      if (p.tenantId !== null) throw new OauthErreur('invalid_scope', 'la portée sonde est réservée à un compte plateforme');
      continue;
    }
    if (s === PORTEE_MAIL_ENVOI) {
      if (p.tenantId !== null) throw new OauthErreur('invalid_scope', 'la portée mail:envoi est réservée à un compte plateforme');
      continue;
    }
    if (PORTEE_COFFRE.test(s)) {
      // Le coffre d'une organisation : jamais pour un compte plateforme, qui n'a aucune organisation à lire.
      if (p.tenantId === null) throw new OauthErreur('invalid_scope', 'les portées du coffre sont réservées à un compte d\'organisation');
      continue;
    }
    const app = appDePortee(s)!;
    // `apps:ecriture:crm` (audience du contrat) vaut `twenty` au registre.
    const reg = await db.mcpApp.findUnique({ where: { appKey: CLE_REGISTRE[app] ?? app } });
    if (!reg || !reg.enabled) throw new OauthErreur('invalid_scope', `application inconnue ou coupée : ${app}`);
  }
  const secret = jetonAleatoire('mcpx');
  const clientId = randomUUID();
  const compte = await db.oauthServiceAccount.create({
    data: { tenantId: p.tenantId, nom, clientId, secretHash: empreinte(secret), scopes, creePar: p.creePar },
  });
  await tracer(db, p.creePar, 'oauth.service.create', compte.id, { nom, scopes, plateforme: p.tenantId === null });
  return { id: compte.id, client_id: clientId, client_secret: secret, nom, scopes };
}

export async function revoquerCompte(db: Db, p: { id: string; tenantId: string | null; acteur: string }): Promise<boolean> {
  const compte = await db.oauthServiceAccount.findUnique({ where: { id: p.id } });
  if (!compte || compte.tenantId !== p.tenantId || compte.revokedAt) return false;
  await db.oauthServiceAccount.update({ where: { id: p.id }, data: { revokedAt: new Date() } });
  await tracer(db, p.acteur, 'oauth.service.revoke', p.id, { plateforme: p.tenantId === null });
  return true;
}

/**
 * Comptes d'organisation dont l'organisation n'est plus vivante (absente, supprimée, suspendue), révoqués ou non : ce que la liste d'une
 * organisation ne montre plus (13/12, faille mesurée par Analytics). Lecture pour l'administration, jamais de secret.
 */
export async function listerOrphelins(db: Pick<PrismaClient, 'oauthServiceAccount' | 'tenant'>) {
  const comptes = await db.oauthServiceAccount.findMany({ where: { tenantId: { not: null } }, orderBy: { createdAt: 'desc' } });
  const ids = Array.from(new Set(comptes.map((c) => c.tenantId as string)));
  const vivants = new Set((await db.tenant.findMany({ where: { id: { in: ids }, deletedAt: null, status: { notIn: ['suspended', 'deleted'] } }, select: { id: true } })).map((t) => t.id));
  return comptes
    .filter((c) => !vivants.has(c.tenantId as string))
    .map((c) => ({ id: c.id, nom: c.nom, organisation: c.tenantId, scopes: c.scopes, cree_le: c.createdAt, revoque_le: c.revokedAt, revoquer: c.revokedAt ? null : `hub compte-service revoquer ${c.id}` }));
}

/** Liste sans aucun secret ni empreinte. */
export async function listerComptes(db: Pick<PrismaClient, 'oauthServiceAccount'>, tenantId: string | null) {
  const lignes = await db.oauthServiceAccount.findMany({ where: { tenantId }, orderBy: { createdAt: 'desc' } });
  return lignes.map((c) => ({
    id: c.id,
    nom: c.nom,
    client_id: c.clientId,
    scopes: c.scopes,
    cree_le: c.createdAt,
    revoque_le: c.revokedAt,
    dernier_usage: c.lastUsedAt,
  }));
}

/**
 * Révoque les comptes de service de ces organisations, à joindre à la MÊME transaction que leur suppression (13/12 : un compte survivait
 * à `hub delete-tenant`). Un jeton `mcps_` déjà émis meurt avec : `verifierJetonService` relit le compte et son organisation.
 */
export function revocationDesComptes(db: Pick<PrismaClient, 'oauthServiceAccount'>, tenantIds: string[]) {
  return db.oauthServiceAccount.updateMany({ where: { tenantId: { in: tenantIds }, revokedAt: null }, data: { revokedAt: new Date() } });
}

/** Grant client_credentials : `client_id` = identifiant du compte, `client_secret` = son secret. */
export async function echangerClientCredentials(db: Db, p: Record<string, string | undefined>) {
  if (!p.client_id || !p.client_secret) throw new OauthErreur('invalid_request', 'client_id et client_secret requis');
  const compte = await db.oauthServiceAccount.findUnique({ where: { clientId: p.client_id } });
  // Même réponse pour un compte inconnu, révoqué ou au mauvais secret : pas d'énumération.
  const ok = compte && !compte.revokedAt && egaux(empreinte(p.client_secret), compte.secretHash);
  if (!compte || !ok) {
    throw new OauthErreur('invalid_client', 'identifiants de compte de service refusés', 401);
  }
  if (!(await organisationVivante(db, compte.tenantId))) {
    throw new OauthErreur('invalid_client', 'organisation de ce compte supprimée ou suspendue : aucun jeton', 401);
  }
  // Portées demandées (sous-ensemble) ou toutes celles du compte.
  let scopes = compte.scopes;
  if (p.scope) {
    const demandees = p.scope.split(' ').filter(Boolean);
    if (demandees.some((d) => !compte.scopes.includes(d))) throw new OauthErreur('invalid_scope', 'portée non déclarée pour ce compte');
    scopes = demandees;
  }
  const jeton = jetonAleatoire('mcps');
  const expiresAt = new Date(Date.now() + SERVICE_TTL_S * 1000);
  await db.oauthServiceToken.create({ data: { tokenHash: empreinte(jeton), compteId: compte.id, scope: scopes.join(' '), expiresAt } });
  await db.oauthServiceAccount.update({ where: { id: compte.id }, data: { lastUsedAt: new Date() } });
  await tracer(db, `service:${compte.id}`, 'oauth.service.token', compte.id, { scopes });
  return { access_token: jeton, token_type: 'Bearer', expires_in: SERVICE_TTL_S, scope: scopes.join(' ') };
}

export type JetonService = {
  compteId: string;
  tenantId: string | null;
  clientId: string;
  scopes: string[];
  expiresAt: Date;
};

/** Jeton `mcps_` → compte, ou null (inconnu, expiré, compte révoqué). */
export async function verifierJetonService(db: Db, brut: string): Promise<JetonService | null> {
  if (!brut.startsWith('mcps_')) return null;
  const t = await db.oauthServiceToken.findUnique({ where: { tokenHash: empreinte(brut) } });
  if (!t || t.expiresAt <= new Date()) return null;
  const compte = await db.oauthServiceAccount.findUnique({ where: { id: t.compteId } });
  if (!compte || compte.revokedAt) return null;
  if (!(await organisationVivante(db, compte.tenantId))) return null;
  return { compteId: compte.id, tenantId: compte.tenantId, clientId: compte.clientId, scopes: t.scope.split(' ').filter(Boolean), expiresAt: t.expiresAt };
}

/** Identifiant de sujet d'un compte de service dans la porte : jamais un UUID de personne. */
export const idService = (compteId: string) => `service:${compteId}`;
export const estService = (hubUserId: string) => hubUserId.startsWith('service:');
export const compteDeService = (hubUserId: string) => hubUserId.slice('service:'.length);

/** Une portée d'outil : lecture (`apps:lecture:<app>`) ou écriture (`apps:ecriture:<app>`). Un outil qui n'est pas en lecture seule exige l'écriture. */
export function porteeOutil(scopes: string[], app: string, lectureSeule: boolean): boolean {
  if (scopes.includes(`apps:ecriture:${app}`)) return true;
  return lectureSeule && scopes.includes(`apps:lecture:${app}`);
}

/** `mcps_` → appelant de la porte, marqué service (aucun email, aucun sujet personne). */
export async function appelantService(db: Db, brut: string): Promise<Appelant | null> {
  const s = await verifierJetonService(db, brut);
  if (!s) return null;
  return {
    hubUserId: idService(s.compteId),
    clientId: s.clientId,
    scope: s.scopes.join(' '),
    email: '',
    name: null,
    userId: '',
    preuve: { par: 'jeton', orgs: [] },
    service: { compteId: s.compteId, tenantId: s.tenantId, scopes: s.scopes },
  };
}

/** Journal sans secret, ni adresse : acteur, action, cible, détails non secrets. */
async function tracer(db: Pick<Db, 'auditLog'>, acteur: string, action: string, cible: string, payload: Record<string, unknown>) {
  await db.auditLog.create({ data: { action, actor: acteur, targetType: 'oauth_service_account', targetId: cible, payload: payload as never } }).catch(() => {});
}
