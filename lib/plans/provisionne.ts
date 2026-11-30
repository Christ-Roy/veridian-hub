/**
 * Compte provisionné : la seule règle (VER-279, décision de Robert du 29/11).
 *
 * Robert, 29/11 : « tout doit etre natif et ouvert completement quand je créer un compte ou que tu m'aide a le faire via le cli si je
 * demande de provisionner un compte c'est qu'il doit etre en max et les curieux que je ne connais pas doivent avoir tout dans la limite
 * du freemium ».
 *
 * - **Provisionné** = créé par une route admin authentifiée (session admin ou secret admin, donc le CLI `hub` aussi). L'origine
 *   (`cli` d'après l'User-Agent du CLI, sinon `admin`) sert à le DIRE, jamais à décider. Un compte de batterie (`isTestAccount`) ne
 *   l'est que sur demande explicite : la batterie simule aussi des curieux.
 * - **Curieux** = tout le reste (inscription publique, Google, fédération) : tout ouvert, plan `free` (limites chiffrées de
 *   PRICING-VERIDIAN).
 *
 * `provisionne_max` est une marque DU HUB (`metadata.plan_offert`), jamais une valeur du fil : le contrat update-plan reste fermé
 * (free|pro|business|enterprise, CONTRAT-BILLING §3.2). Elle se projette en `enterprise` + `grant_manual` chez chaque app (Academy :
 * `entreprise`, sa grille), donc immunisée contre Stripe et la machine d'essai (§3.4.4). Ce n'est PAS `internal` (équipe Veridian) :
 * les rapports lisent la marque pour les distinguer.
 */
import { isTestAccount } from '@/lib/sync/test-residue';

export const PLAN_PROVISIONNE_MAX = 'provisionne_max' as const;

/**
 * Source locale d'un plan `free` de curieux : notée au Hub pour que le plan ne soit jamais « absent », JAMAIS envoyée à une app.
 * Pourquoi pas `grant_manual` : Analytics (Rybbit) immunise tout `grant_manual`, même free (updatePlan.ts), et le premier abonné
 * resterait en free (le défaut du 22/11).
 */
export const SOURCE_FREEMIUM = 'freemium' as const;

export type OrigineProvision = 'admin' | 'cli';

/** Les apps à plan, et ce que `provisionne_max` y vaut. Prospection range `enterprise` en `business`, son plus haut (§3.2bis). */
export const PROJECTION_PROVISIONNE_MAX = {
  notifuse: 'enterprise',
  prospection: 'enterprise',
  analytics: 'enterprise',
  crm: 'enterprise',
  academy: 'entreprise',
  builder: 'enterprise',
} as const;
export type AppProjetee = keyof typeof PROJECTION_PROVISIONNE_MAX;

/** Les apps réservées (`tenant_apps`) qu'un compte provisionné a cochées d'office. Le CMS s'éteint : jamais coché. */
export const APPS_COCHEES_PROVISIONNE = ['twenty', 'analytics', 'academy', 'builder'] as const;

/** Toutes les apps qu'une invitation d'un compte provisionné ouvre (le CMS s'éteint). */
export const APPS_INVITATION_PROVISIONNE = ['hub', 'notifuse', 'prospection', 'analytics', 'crm'] as const;

export const USER_AGENT_CLI = 'Veridian-Hub-CLI/';

type Meta = Record<string, unknown>;
const asMeta = (m: unknown): Meta => (m && typeof m === 'object' && !Array.isArray(m) ? (m as Meta) : {});

/** Le compte porte-t-il le plan offert `provisionne_max` ? */
export const estProvisionneMax = (metadata: unknown): boolean => asMeta(metadata).plan_offert === PLAN_PROVISIONNE_MAX;

export type MarqueProvision = { origine: OrigineProvision; par: string; le: string };

export function marqueProvision(metadata: unknown): MarqueProvision | null {
  const m = asMeta(metadata).provisionne;
  if (!m || typeof m !== 'object') return null;
  const { origine, par, le } = m as Record<string, unknown>;
  if ((origine !== 'admin' && origine !== 'cli') || typeof par !== 'string' || typeof le !== 'string') return null;
  return { origine, par, le };
}

/** L'origine d'une création admin, d'après l'User-Agent : pour le dire, pas pour décider. */
export const origineDe = (headers: Pick<Headers, 'get'>): OrigineProvision =>
  (headers.get('user-agent') ?? '').startsWith(USER_AGENT_CLI) ? 'cli' : 'admin';

/**
 * Faut-il provisionner en max ce compte créé par une route admin ? Oui, sauf compte de batterie (il ne l'est que si on le demande),
 * et sauf refus explicite (`provisionne: false`).
 */
export function doitProvisionner(email: string, demande?: boolean): boolean {
  if (demande !== undefined) return demande;
  return !isTestAccount(email);
}

/** Le plan qu'une app reçoit d'un compte provisionné, avec sa source. */
export const planProvisionne = (app: AppProjetee): { plan: string; planSource: 'grant_manual' } => ({
  plan: PROJECTION_PROVISIONNE_MAX[app],
  planSource: 'grant_manual',
});

/** Clés de `metadata` que la provision pose (fusionnées par la base, lib/tenants/metadata-fusion.ts). */
export function clesDeMarque(m: MarqueProvision): Meta {
  return {
    plan_offert: PLAN_PROVISIONNE_MAX,
    provisionne: m,
    notifuse_plan: PROJECTION_PROVISIONNE_MAX.notifuse,
    // Lu par l'immunité Stripe de Notifuse (utils/stripe/prisma-sync.ts), comme les plans offerts d'avant.
    notifuse_plan_source: PLAN_PROVISIONNE_MAX,
    notifuse_plan_set_at: m.le,
    notifuse_plan_set_by: m.par,
  };
}
