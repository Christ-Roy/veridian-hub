/**
 * Verdict d'identité rendu à la tâche `hub-oidc` (docs/OIDC-FOURNISSEUR.md, « Interface », figé). Les règles restent ici, dans le Hub :
 * session du Hub et sa révocation par `authAt`, emprunt, compte supprimé, preuve d'adresse, organisations et connexion obligatoire.
 * `hub-oidc` n'en recopie aucune. Une lecture ratée lève : la route répond autre chose que 200 et `hub-oidc` refuse (fermé par défaut).
 *
 * `orgs` : la règle du rebond (`organisationsPourRebond` : vivantes, non suspendues, rôle porté seulement là où `ROLE_PORTE` l'ouvre),
 * moins les organisations que cette preuve n'ouvre pas (`fermees`). `email_verified` faux : `hub-oidc` n'émet aucun code.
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
      amr: string[];
      orgs: OrgOidc[];
      orgs_fermees: OrgFermeeOidc[];
    };

export type DbVerdict = DbObligation & Pick<PrismaClient, 'user' | 'tenant' | 'tenantMember' | 'organisation'>;

/** Ce que `auth()` rend du Hub (types/next-auth.d.ts), réduit à ce que le verdict lit. */
export type SessionHub = {
  user?: { id?: string; authAt?: number; federe?: boolean; federeOrg?: string; preuves?: Record<string, PreuveOrg>; impersonated?: boolean } | null;
} | null;

const NON: Verdict = { connecte: false };

type Compte = { supabaseUserId: string | null; email: string; emailVerified: Date | null; name: string | null; sessionsValidAfter: Date | null };
const CHAMPS = { supabaseUserId: true, email: true, emailVerified: true, name: true, sessionsValidAfter: true } as const;

async function construire(db: DbVerdict, u: Compte & { supabaseUserId: string }, preuve: Preuve, auth: { auth_time: number | null; amr: string[] }, env: NodeJS.ProcessEnv): Promise<Verdict> {
  const hubUserId = u.supabaseUserId;
  const f = await fermees(db, hubUserId, preuve);
  const ferme = new Set(f.map((x) => x.tenantId));
  const ouvertes = (await organisationsPourRebond(db, hubUserId, env)).filter((o) => !ferme.has(o.hub_tenant_id));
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
  return construire(db, { ...u, supabaseUserId: u.supabaseUserId }, preuveDeSession(session), { auth_time: authAt || null, amr: s.federe === true ? ['fed'] : ['pwd'] }, env);
}

/** Hors navigateur (jeton rafraîchi, userinfo) : le compte existe et n'est pas supprimé. Preuve : le dernier passage chez son fournisseur. */
export async function verdictDeCompte(db: DbVerdict, hubUserId: string, env: NodeJS.ProcessEnv = process.env): Promise<Verdict> {
  const u = await db.user.findFirst({ where: { supabaseUserId: hubUserId }, select: CHAMPS });
  if (!u?.supabaseUserId) return NON;
  return construire(db, { ...u, supabaseUserId: u.supabaseUserId }, { par: 'personne' }, { auth_time: null, amr: [] }, env);
}
