/**
 * Première entrée par OIDC dans une app à espace (30/11, Veridian Builder) : le rebond crée l'espace d'une app à la première
 * ouverture, l'OIDC ne le faisait pas. Un compte prouvé qui se connectait à Builder n'avait ni organisation ni espace, donc rien
 * à signer pour le relais IA (« Identité Veridian absente de votre session »). Ici, au moment où `hub-oidc` demande le verdict
 * pour ce client, l'espace manquant est créé (organisation comprise, `ensureAppWorkspace`), puis le verdict est relu.
 * Jamais pour un compte non prouvé, un emprunt ou une app coupée par l'utilisateur ; jamais bloquant (un échec se journalise,
 * la connexion continue).
 */
import type { PrismaClient } from '@prisma/client';

import { ESPACE_APPS, ensureAppWorkspace } from '@/lib/apps/espace-app';
import type { Verdict } from '@/lib/oidc/verdict';

/** Les apps OIDC dont l'espace naît à la première connexion. Le CRM et Academy l'ont par le rebond. */
export const ESPACE_A_LA_PREMIERE_ENTREE = ['builder'] as const;
type AppPremiere = (typeof ESPACE_A_LA_PREMIERE_ENTREE)[number];

type Db = Parameters<typeof ensureAppWorkspace>[1] & Pick<PrismaClient, 'oidcClient'>;
type Deps = { ouvrir?: typeof ensureAppWorkspace };

export async function ouvrirEspaceALaPremiereEntree(db: Db, clientId: string, v: Verdict, deps: Deps = {}): Promise<'cree' | 'deja' | 'non_concerne' | `echec: ${string}`> {
  if (!v.connecte || !v.email_verified) return 'non_concerne';
  const client = await db.oidcClient.findUnique({ where: { clientId }, select: { app: true, actif: true } }).catch(() => null);
  const app = client?.actif ? (ESPACE_A_LA_PREMIERE_ENTREE as readonly string[]).find((a) => a === client.app) as AppPremiere | undefined : undefined;
  if (!app) return 'non_concerne';
  const cfg = ESPACE_APPS[app];
  // Coupée par l'utilisateur ou un admin : on ne rouvre rien.
  const ligne = await db.tenantApp.findFirst({ where: { userId: v.hub_user_id, appKey: cfg.appKey }, select: { enabled: true } }).catch(() => null);
  if (ligne && ligne.enabled === false) return 'non_concerne';
  const tenants = await db.tenant.findMany({ where: { userId: v.hub_user_id, deletedAt: null }, select: { metadata: true } });
  const aDeja = tenants.some((t) => Boolean(((t.metadata as Record<string, { workspace_id?: unknown } | undefined> | null)?.[app])?.workspace_id));
  if (aDeja) return 'deja';
  const r = await (deps.ouvrir ?? ensureAppWorkspace)(cfg, db, { hubUserId: v.hub_user_id, email: v.email, name: v.nom }).catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : 'erreur' }));
  if (r.ok) {
    console.info(JSON.stringify({ tag: '[oidc][premiere-entree]', app, issue: 'cree' }));
    return 'cree';
  }
  console.error(JSON.stringify({ tag: '[oidc][premiere-entree]', app, issue: 'echec', error: String(r.error).slice(0, 160) }));
  return `echec: ${String(r.error).slice(0, 120)}`;
}
