/**
 * Les comptes provisionnés par Robert ou à sa demande (VER-279) : la liste, en LECTURE SEULE, et le plan de migration vers
 * `provisionne_max`. Rien ici n'écrit ; l'écriture est `provisionnerCompteMax`, appelée par la route seulement sur `appliquer`.
 *
 * « Créé par un admin ou le CLI » se lit à deux endroits, jamais deviné d'après l'adresse :
 *   - le journal : `admin.user.create` avec `already_existed: false` (la route admin a créé le compte) ;
 *   - la marque `metadata.provisionne` (comptes créés depuis le 29/11).
 * Exclus : les comptes de batterie (`isTestAccount`, `e2e-sso-*`), et donc toute inscription publique (elle ne passe pas par la route
 * admin ; une invitation admin d'un compte inscrit seul ne le rend pas « créé par un admin »).
 * Un abonnement Stripe EN COURS (`active`, `trialing`, `past_due`, `unpaid`) se marque : la migration le saute toujours.
 *
 * Limite : un compte créé par la route admin AVANT le journal d'audit n'y est pas ; il ne se rattrape qu'à la main.
 */
import { adminsPlateforme } from '@/lib/admin/liste-admins';
import type { PrismaClient } from '@prisma/client';

import { estCompteDeTest } from '@/lib/email/compte-de-test';
import { readAppPlan, type PlanApp } from '@/lib/plans/app-plan';
import { estProvisionneMax, marqueProvision, PLAN_PROVISIONNE_MAX } from '@/lib/plans/provisionne';
import { isTestAccount } from '@/lib/sync/test-residue';

export const STATUTS_STRIPE_EN_COURS = ['active', 'trialing', 'past_due', 'unpaid'] as const;

export type PlanLu = { plan: string | null; source: string | null };

export type CompteProvisionne = {
  hub_user_id: string;
  /** Seulement sur demande (`adresses`), jamais par défaut : le dépôt est public, le CLI s'affiche dans des transcriptions. */
  email?: string;
  /** D'où l'on sait que c'est un compte admin. */
  /** `admin_plateforme` (30/11) : le compte du propriétaire de la plateforme n'est pas un curieux, même inscrit seul. */
  preuve: 'marque' | 'journal' | 'admin_plateforme';
  cree_le: string | null;
  tenant_id: string | null;
  /** Plan offert au Hub (`provisionne_max`, `internal`, `lifetime_*`), ou null. */
  plan_offert: string | null;
  plans: Record<'notifuse' | 'prospection' | PlanApp, PlanLu>;
  stripe: { en_cours: boolean; statuts: string[] };
};

export type Lectures = {
  /** hub_user_id des administrateurs de plateforme (PLATFORM_ADMINS). */
  admins?: ReadonlySet<string>;
  audits: Array<{ targetId: string | null; payload: unknown; createdAt: Date }>;
  users: Array<{ id: string; email: string; supabaseUserId: string | null; createdAt: Date }>;
  tenants: Array<{ id: string; userId: string; metadata: unknown; notifusePlan: string | null; prospectionPlan: string | null; createdAt: Date }>;
  subs: Array<{ userId: string; status: string }>;
};

const APPS_META: readonly PlanApp[] = ['analytics', 'crm', 'academy', 'builder'];
const asMeta = (m: unknown): Record<string, unknown> => (m && typeof m === 'object' && !Array.isArray(m) ? (m as Record<string, unknown>) : {});

/** Plan offert du Hub : la marque d'abord, puis les sources offertes d'avant (Notifuse). */
function planOffert(metadata: unknown): string | null {
  if (estProvisionneMax(metadata)) return PLAN_PROVISIONNE_MAX;
  const s = asMeta(metadata).notifuse_plan_source;
  return typeof s === 'string' && ['internal', 'lifetime_partner', 'lifetime_site_vitrine'].includes(s) ? s : null;
}

/** Pur : assemble la liste à partir des lectures (testé sur des données simulées). */
export function assembler(l: Lectures, opts: { adresses?: boolean } = {}): CompteProvisionne[] {
  const crees = new Map<string, Date>();
  for (const a of l.audits) {
    const p = asMeta(a.payload);
    if (!a.targetId || p.already_existed !== false) continue;
    const avant = crees.get(a.targetId);
    if (!avant || a.createdAt < avant) crees.set(a.targetId, a.createdAt);
  }
  const tenantDe = (hubUserId: string | null) =>
    hubUserId ? l.tenants.filter((t) => t.userId === hubUserId).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0] ?? null : null;

  const out: CompteProvisionne[] = [];
  for (const u of l.users) {
    if (!u.supabaseUserId) continue;
    if (isTestAccount(u.email) || estCompteDeTest(u.email)) continue;
    const t = tenantDe(u.supabaseUserId);
    const marque = marqueProvision(t?.metadata);
    const journal = crees.get(u.id);
    const admin = l.admins?.has(u.supabaseUserId.toLowerCase()) ?? false;
    if (!marque && !journal && !admin) continue;
    const meta = t?.metadata;
    const statuts = l.subs.filter((s) => s.userId === u.supabaseUserId).map((s) => s.status);
    const plans = {
      notifuse: { plan: t?.notifusePlan ?? null, source: (asMeta(meta).notifuse_plan_source as string | undefined) ?? null },
      prospection: { plan: t?.prospectionPlan ?? null, source: estProvisionneMax(meta) ? 'grant_manual' : null },
    } as CompteProvisionne['plans'];
    for (const app of APPS_META) plans[app] = readAppPlan(meta, app);
    out.push({
      hub_user_id: u.supabaseUserId,
      ...(opts.adresses ? { email: u.email } : {}),
      preuve: marque ? 'marque' : journal ? 'journal' : 'admin_plateforme',
      cree_le: journal?.toISOString() ?? marque?.le ?? u.createdAt.toISOString(),
      tenant_id: t?.id ?? null,
      plan_offert: planOffert(meta),
      plans,
      stripe: { en_cours: statuts.some((s) => (STATUTS_STRIPE_EN_COURS as readonly string[]).includes(s)), statuts },
    });
  }
  return out.sort((a, b) => (a.cree_le ?? '').localeCompare(b.cree_le ?? ''));
}

export type PlanMigration = {
  a_migrer: string[];
  sautes: Array<{ hub_user_id: string; raison: 'exclu' | 'stripe_en_cours' | 'deja_provisionne' | 'plan_offert_autre' }>;
};

/**
 * Pur : quels comptes la migration passerait en `provisionne_max`. Tout abonnement Stripe en cours est sauté, sans exception
 * (`--sauf-stripe` est obligatoire). Un autre plan offert (`internal`, `lifetime_*`) n'est jamais écrasé : il se tranche à part.
 * `exclure` : comptes qu'on ne touche pas, quoi qu'il arrive (une organisation hors chantier, comme ASD le 29/11), passé avant tout.
 */
export function planDeMigration(comptes: CompteProvisionne[], opts: { exclure?: readonly string[] } = {}): PlanMigration {
  const plan: PlanMigration = { a_migrer: [], sautes: [] };
  const exclus = new Set(opts.exclure ?? []);
  for (const c of comptes) {
    if (exclus.has(c.hub_user_id)) plan.sautes.push({ hub_user_id: c.hub_user_id, raison: 'exclu' });
    else if (c.stripe.en_cours) plan.sautes.push({ hub_user_id: c.hub_user_id, raison: 'stripe_en_cours' });
    else if (c.plan_offert === PLAN_PROVISIONNE_MAX) plan.sautes.push({ hub_user_id: c.hub_user_id, raison: 'deja_provisionne' });
    else if (c.plan_offert) plan.sautes.push({ hub_user_id: c.hub_user_id, raison: 'plan_offert_autre' });
    else plan.a_migrer.push(c.hub_user_id);
  }
  return plan;
}

type Db = Pick<PrismaClient, 'auditLog' | 'user' | 'tenant' | 'subscription'>;

/** Lit la base (quatre requêtes) et assemble. Aucune écriture. */
export async function lireComptesProvisionnes(db: Db, opts: { adresses?: boolean } = {}): Promise<CompteProvisionne[]> {
  const [audits, marques] = await Promise.all([
    db.auditLog.findMany({ where: { action: 'admin.user.create' }, select: { targetId: true, payload: true, createdAt: true } }),
    db.tenant.findMany({ where: { deletedAt: null, metadata: { path: ['plan_offert'], equals: PLAN_PROVISIONNE_MAX } }, select: { userId: true } }),
  ]);
  const idsJournal = Array.from(new Set(audits.flatMap((a) => (a.targetId && asMeta(a.payload).already_existed === false ? [a.targetId] : []))));
  // Les administrateurs de plateforme, inscrits seuls (Robert le 08/02) : hors du journal admin, ils restaient en freemium (30/11).
  const admins = adminsPlateforme();
  const idsMarque = Array.from(new Set([...marques.map((m) => m.userId), ...Array.from(admins)]));
  const users = await db.user.findMany({
    where: { OR: [{ id: { in: idsJournal } }, { supabaseUserId: { in: idsMarque } }] },
    select: { id: true, email: true, supabaseUserId: true, createdAt: true },
  });
  const hubIds = users.flatMap((u) => (u.supabaseUserId ? [u.supabaseUserId] : []));
  const [tenants, subs] = await Promise.all([
    db.tenant.findMany({
      where: { userId: { in: hubIds }, deletedAt: null },
      select: { id: true, userId: true, metadata: true, notifusePlan: true, prospectionPlan: true, createdAt: true },
    }),
    db.subscription.findMany({ where: { userId: { in: hubIds } }, select: { userId: true, status: true } }),
  ]);
  return assembler({ admins, audits, users, tenants, subs: subs as Lectures['subs'] }, opts);
}
