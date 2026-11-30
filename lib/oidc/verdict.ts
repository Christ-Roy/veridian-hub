/**
 * Verdict d'identité rendu à la tâche `hub-oidc` (docs/OIDC-FOURNISSEUR.md, « Interface », figé). Les règles restent ici, dans le Hub :
 * session du Hub et sa révocation par `authAt`, emprunt, compte supprimé, preuve d'adresse, organisations et connexion obligatoire.
 * `hub-oidc` n'en recopie aucune. Une lecture ratée lève : la route répond autre chose que 200 et `hub-oidc` refuse (fermé par défaut).
 *
 * `orgs` : la règle du rebond (`organisationsPourRebond` : vivantes, non suspendues, rôle porté seulement là où `ROLE_PORTE` l'ouvre),
 * moins les organisations que cette preuve n'ouvre pas (`fermees`). L'OIDC n'ouvre jamais plus que le rebond (Robert/parente, 29/11).
 * `email_verified` faux : `hub-oidc` n'émet aucun code.
 * `amr` (facultatif en OIDC) : `["fed"]` seulement quand la session vient du fournisseur d'une organisation ; sinon OMIS, ni vide ni deviné.
 * Le jeton Auth.js ne garde pas la méthode (mot de passe, Google, Microsoft, One Tap, code) : affirmer `["pwd"]` serait faux.
 */
import type { PrismaClient } from '@prisma/client';

import { fermees, preuveDeSession, type DbObligation, type Preuve } from '@/lib/federation/obligation';
import type { PreuveOrg } from '@/lib/federation/duree';
import { organisationsPourRebond, type RoleOrg } from '@/lib/tenants/roles';

export type OrgOidc = { id: string; nom: string; role: RoleOrg };
export type OrgFermeeOidc = { id: string; porte: string };
export type Verdict =
  | { connecte: false }
  | {
      connecte: true;
      hub_user_id: string;
      email: string;
      email_verified: boolean;
      nom: string | null;
      auth_time: number | null;
      amr?: ['fed'];
      orgs: OrgOidc[];
      orgs_fermees: OrgFermeeOidc[];
    };

export type DbVerdict = DbObligation & Pick<PrismaClient, 'user' | 'tenant' | 'tenantMember' | 'organisation'>;

/** Ce que `auth()` rend du Hub (types/next-auth.d.ts), réduit à ce que le verdict lit. */
export type SessionHub = {
  user?: { id?: string; authAt?: number; federe?: boolean; federeOrg?: string; preuves?: Record<string, PreuveOrg>; impersonated?: boolean };
} | null;

const NON: Verdict = { connecte: false };

type Compte = { supabaseUserId: string | null; email: string; emailVerified: Date | null; name: string | null; sessionsValidAfter: Date | null };
const CHAMPS = { supabaseUserId: true, email: true, emailVerified: true, name: true, sessionsValidAfter: true } as const;

async function construire(db: DbVerdict, u: Compte & { supabaseUserId: string }, preuve: Preuve, auth: { auth_time: number | null; amr?: ['fed'] }, env: NodeJS.ProcessEnv): Promise<Verdict> {
  const hubUserId = u.supabaseUserId;
  const f = await fermees(db, hubUserId, preuve);
  const ferme = new Set(f.map((x) => x.tenantId));
  const parRebond = (await organisationsPourRebond(db, hubUserId, env)).filter((o) => !ferme.has(o.hub_tenant_id));
  // Option (b) de la parente (30/11) : une organisation dont le compte est PROPRIÉTAIRE entre dans le jeton OIDC même si ROLE_PORTE
  // ne lui est pas ouvert (aucun rôle délégué à protéger) ; sans elle, Builder ne pouvait servir aucun vrai compte. Un MEMBRE suit
  // toujours ROLE_PORTE (VER-245, fermé sans Robert). Le rebond des apps ne change pas : ceci ne vit que dans le verdict OIDC.
  const proprietes = await db.tenant.findMany({ where: { userId: hubUserId, deletedAt: null, status: { notIn: ['suspended', 'deleted'] } }, select: { id: true } });
  const vues = new Set(parRebond.map((o) => o.hub_tenant_id));
  const ouvertes = [
    ...parRebond,
    ...proprietes.filter((t) => !vues.has(t.id) && !ferme.has(t.id)).map((t) => ({ hub_tenant_id: t.id, role: 'owner' as const })),
  ];
  const ids = ouvertes.map((o) => o.hub_tenant_id);
  const tenants = ids.length ? await db.tenant.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
  const noms = ids.length ? await db.organisation.findMany({ where: { tenantId: { in: ids } }, select: { tenantId: true, nomAffiche: true } }) : [];
  const nomDe = (id: string) => noms.find((n) => n.tenantId === id)?.nomAffiche ?? tenants.find((t) => t.id === id)?.name ?? id;
  return {
    connecte: true,
    hub_user_id: hubUserId,
    email: u.email,
    email_verified: Boolean(u.emailVerified),
    nom: u.name,
    ...auth,
    orgs: ouvertes.map((o) => ({ id: o.hub_tenant_id, nom: nomDe(o.hub_tenant_id), role: o.role })),
    orgs_fermees: f.map((x) => ({ id: x.tenantId, porte: x.porte })),
  };
}

/**
 * La session du navigateur, lue par `auth()` (le callback `jwt` d'`auth.ts` a déjà refusé un jeton révoqué, expiré ou hors de sa borne).
 * La révocation est relue ici aussi, sur `authAt` et jamais sur `iat` : la règle ne dépend pas d'un seul endroit.
 */
export async function verdictDeSession(db: DbVerdict, session: SessionHub, env: NodeJS.ProcessEnv = process.env): Promise<Verdict> {
  const s = session?.user;
  if (!s?.id || s.impersonated === true) return NON;
  const u = await db.user.findUnique({ where: { id: s.id }, select: CHAMPS });
  if (!u?.supabaseUserId) return NON;
  const authAt = typeof s.authAt === 'number' ? s.authAt : 0;
  if (u.sessionsValidAfter && authAt < Math.floor(u.sessionsValidAfter.getTime() / 1000)) return NON;
  return construire(db, { ...u, supabaseUserId: u.supabaseUserId }, preuveDeSession(session), { auth_time: authAt || null, ...(s.federe === true ? { amr: ['fed'] as ['fed'] } : {}) }, env);
}

/** Hors navigateur (jeton rafraîchi, userinfo) : le compte existe et n'est pas supprimé. Preuve : le dernier passage chez son fournisseur. Sans session : `auth_time` nul, pas d'`amr`. */
export async function verdictDeCompte(db: DbVerdict, hubUserId: string, env: NodeJS.ProcessEnv = process.env): Promise<Verdict> {
  const u = await db.user.findFirst({ where: { supabaseUserId: hubUserId }, select: CHAMPS });
  if (!u?.supabaseUserId) return NON;
  return construire(db, { ...u, supabaseUserId: u.supabaseUserId }, { par: 'personne' }, { auth_time: null }, env);
}
