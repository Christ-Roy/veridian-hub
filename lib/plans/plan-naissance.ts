/**
 * Plan d'un compte provisionné à la naissance d'un espace d'app (VER-279, Robert 29/11 : « si je demande de provisionner un compte
 * c'est qu'il doit etre en max »). Mail et Prospection lisent le plan au tenant quand ils créent l'espace ; les apps à espace (CRM,
 * Academy, Analytics) le créent en `free` et attendent qu'on le leur pousse. Sans ce geste, « à la création » ne posait rien : un
 * compte en max ouvrait Analytics en free (mesuré en prod le 29/11, reconcile `plan_unset` sur l'organisation 38a19756).
 * Jamais bloquant : l'espace existe déjà, un refus se journalise et reconcile le voit.
 */
import { readAppPlan, setAppPlan } from '@/lib/plans/app-plan';
import { estProvisionneMax, planProvisionne } from '@/lib/plans/provisionne';

export type AppAEspace = 'analytics' | 'crm' | 'academy' | 'builder';
export type IssueNaissance = 'pose' | 'deja' | 'non_concerne' | `refus: ${string}`;

type PlanDb = Parameters<typeof setAppPlan>[0];

export async function poserPlanALaNaissance(
  db: PlanDb,
  tenant: { id: string; metadata: unknown },
  app: AppAEspace,
  deps: { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch; pousser?: typeof setAppPlan } = {},
): Promise<IssueNaissance> {
  if (!estProvisionneMax(tenant.metadata)) return 'non_concerne';
  const { plan, planSource } = planProvisionne(app);
  const lu = readAppPlan(tenant.metadata, app);
  if (lu.plan === plan && lu.source === planSource) return 'deja';
  let erreur: string;
  try {
    const r = await (deps.pousser ?? setAppPlan)(
      db,
      { tenantId: tenant.id, app, plan, planSource, reason: "provisionne_max : plan posé à la naissance de l'espace", setBy: 'hub' },
      { env: deps.env, fetchImpl: deps.fetchImpl },
    );
    if (r.ok) return 'pose';
    erreur = r.error;
  } catch (err) {
    erreur = err instanceof Error ? err.message : 'erreur';
  }
  console.error(JSON.stringify({ tag: '[plans][naissance] refus', app, t8: tenant.id.slice(0, 8), error: erreur.slice(0, 160) }));
  return `refus: ${erreur.slice(0, 120)}`;
}
