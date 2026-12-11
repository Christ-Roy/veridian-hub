/**
 * Le plafond du dossier d'un atelier (parente, 29/11, avant l'ouverture aux inconnus ; aligné sur le job de l'infra) : fixé
 * AU DISPATCH, Meta `quota_mo` (Mio), que l'atelier reçoit en `ATELIER_QUOTA_MO` ; au début de chaque `/tour` il mesure
 * son dossier et refuse au-delà (événement `erreur` `espace_plein`). Filet dur de l'infra : l'allocation échoue au-delà de
 * 2 × quota (tâche `hub-atelier-plafond`) ; le refus propre arrive bien avant.
 * Une seule fonction décide du chiffre, `plafondAtelierMo(plan)` : freemium et sans plan 200 ; pro et business 1024 ;
 * enterprise, provisionne_max et internal 2560. Un plan inconnu prend 200. Un changement de plan ne change pas le quota d'un
 * atelier déjà né : « Débrancher et fermer » puis « Connecter Claude » le redispatche avec le nouveau.
 */
export const QUOTA_FREEMIUM_MO = 200;

const PAR_PLAN: Record<string, number> = {
  free: QUOTA_FREEMIUM_MO,
  freemium: QUOTA_FREEMIUM_MO,
  pro: 1024,
  business: 1024,
  enterprise: 2560,
  entreprise: 2560, // grille d'Academy
  provisionne_max: 2560,
  internal: 2560,
};

/** Le quota, en Mio, du dossier d'atelier pour ce plan. Sans plan ou plan inconnu : freemium. */
export function plafondAtelierMo(plan: string | null | undefined): number {
  return (typeof plan === 'string' && PAR_PLAN[plan.toLowerCase().trim()]) || QUOTA_FREEMIUM_MO;
}

type TenantPlans = { notifusePlan?: string | null; prospectionPlan?: string | null; metadata?: unknown };

/**
 * Le quota d'un tenant : le plus généreux de ses plans (le Hub n'a pas de plan unique, chaque app a le sien :
 * `notifusePlan`, `prospectionPlan`, `metadata.<app>_plan`, et `metadata.ia_plan` s'il existe), chacun lu par
 * `plafondAtelierMo`.
 */
export function quotaDuTenantMo(t: TenantPlans | null | undefined): number {
  if (!t) return QUOTA_FREEMIUM_MO;
  const meta = (t.metadata && typeof t.metadata === 'object' ? t.metadata : {}) as Record<string, unknown>;
  const plans = [t.notifusePlan, t.prospectionPlan, ...['ia', 'crm', 'analytics', 'academy'].map((a) => meta[`${a}_plan`])];
  return Math.max(QUOTA_FREEMIUM_MO, ...plans.map((p) => (typeof p === 'string' ? plafondAtelierMo(p) : QUOTA_FREEMIUM_MO)));
}

const lisible = (mo: number) => (mo >= 1024 && mo % 1024 === 0 ? `${mo / 1024} Go` : mo >= 1024 ? `${(mo / 1024).toFixed(1).replace('.', ',')} Go` : `${mo} Mo`);

/** Le message de l'espace plein, jamais une erreur muette (relais de la fenêtre et du CRM). */
export function messageEspacePlein(utiliseMo: unknown, quotaMo: unknown): string {
  const u = typeof utiliseMo === 'number' && utiliseMo >= 0 ? `${Math.round(utiliseMo)} Mo` : 'plus que permis';
  const q = typeof quotaMo === 'number' && quotaMo > 0 ? lisible(quotaMo) : 'la limite de votre offre';
  return `L'espace de votre assistant est plein (${u} sur ${q}, la limite de votre offre). Videz d'anciennes conversations depuis Mon IA, ou passez à une offre supérieure.`;
}
