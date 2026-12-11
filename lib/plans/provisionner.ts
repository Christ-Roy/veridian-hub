/**
 * Provisionner un compte en `provisionne_max` (VER-279) : le geste unique derrière la création admin (`POST /api/admin/users/create`,
 * donc `hub users:create`) et la migration des comptes existants (`hub comptes provisionnes --migrer`). La règle vit dans
 * `lib/plans/provisionne.ts`.
 *
 * Ce qu'il fait, sans aucun geste après :
 *  1. le tenant Hub (créé s'il manque), marqué `plan_offert = provisionne_max` avec son origine ;
 *  2. le plan offert au Hub pour Notifuse et Prospection (colonnes), et pour Analytics, le CRM et Academy dès que leur espace naît
 *     (`choisirPlanInitial`) ;
 *  3. les apps réservées cochées (CRM, Analytics, Academy) ; une coupure explicite (`enabled=false`) n'est jamais levée en silence ;
 *  4. le plan repoussé aux espaces qui existent déjà. Un refus d'une app ne défait rien : il est rendu, et reconcile le lit.
 * Mon IA, la porte MCP et les connecteurs sont ouverts à tout compte : rien à poser ici.
 */
import type { PrismaClient } from '@prisma/client';

import type { NotifuseClient } from '@/lib/notifuse/client';
import { readAppPlan, setAppPlan, tenantHasApp, type PlanApp } from '@/lib/plans/app-plan';
import {
  APPS_COCHEES_PROVISIONNE,
  clesDeMarque,
  PROJECTION_PROVISIONNE_MAX,
  type OrigineProvision,
} from '@/lib/plans/provisionne';
import { pushProspectionPlan } from '@/lib/prospection/plan-push';
import { setTenantAppEnabled } from '@/lib/tenant-apps';
import { assurerTenantHub } from '@/lib/tenants/assurer';
import { fusionnerMetadata } from '@/lib/tenants/metadata-fusion';

/** Issue par app : `pose` (poussé et accepté), `a_la_creation` (l'espace n'existe pas encore : il naîtra au plan offert), `refus: …`. */
export type IssueApp = 'pose' | 'a_la_creation' | 'deja' | 'coupee' | `refus: ${string}`;

export type ResultatProvision = {
  tenantId: string;
  origine: OrigineProvision;
  plans: Record<'notifuse' | 'prospection' | PlanApp, IssueApp>;
  apps: Record<(typeof APPS_COCHEES_PROVISIONNE)[number], IssueApp>;
};

type Db = Pick<PrismaClient, 'tenant' | 'tenantApp' | 'tenantTrial' | 'subscription' | '$executeRaw' | '$transaction'>;

export type DepsProvision = {
  notifuse?: Pick<NotifuseClient, 'updatePlan'> | null;
  pousserProspection?: typeof pushProspectionPlan;
  pousserApp?: typeof setAppPlan;
  maintenant?: () => Date;
};

const APPS_A_ESPACE: readonly PlanApp[] = ['analytics', 'crm', 'academy', 'builder'];

export async function provisionnerCompteMax(
  db: Db,
  compte: { hubUserId: string; email: string; name?: string | null },
  marque: { origine: OrigineProvision; par: string },
  deps: DepsProvision = {},
): Promise<ResultatProvision> {
  const maintenant = (deps.maintenant ?? (() => new Date()))();
  const email = compte.email.trim().toLowerCase();
  const tenantId = await assurerTenantHub(db, email, compte.hubUserId, compte.name ?? null);
  const avant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { metadata: true, notifuseWorkspaceSlug: true, prospectionProvisionedAt: true },
  });

  // 1 + 2. La marque et les plans du Hub, fusionnés par la base (jamais le JSON entier relu avant).
  await fusionnerMetadata(db, tenantId, clesDeMarque({ origine: marque.origine, par: marque.par, le: maintenant.toISOString() }));
  await db.tenant.update({
    where: { id: tenantId },
    data: { notifusePlan: PROJECTION_PROVISIONNE_MAX.notifuse, prospectionPlan: PROJECTION_PROVISIONNE_MAX.prospection },
    select: { id: true },
  });

  // 3. Les apps réservées cochées, sauf coupure explicite.
  const lignes = await db.tenantApp.findMany({
    where: { userId: compte.hubUserId, appKey: { in: [...APPS_COCHEES_PROVISIONNE] } },
    select: { appKey: true, enabled: true },
  });
  const apps = {} as ResultatProvision['apps'];
  for (const appKey of APPS_COCHEES_PROVISIONNE) {
    const ligne = (lignes ?? []).find((l) => l.appKey === appKey);
    if (ligne && ligne.enabled === false) {
      apps[appKey] = 'coupee';
      continue;
    }
    if (ligne?.enabled) {
      apps[appKey] = 'deja';
      continue;
    }
    await setTenantAppEnabled(db, { userUuid: compte.hubUserId, appKey, enabled: true, actorEmail: marque.par });
    apps[appKey] = 'pose';
  }

  // 4. Les espaces qui existent déjà reçoivent le plan offert.
  const plans = {} as ResultatProvision['plans'];
  const raison = `compte provisionné (VER-279, ${marque.origine})`;
  if (avant?.notifuseWorkspaceSlug) {
    if (!deps.notifuse) plans.notifuse = 'refus: notifuse_not_configured';
    else {
      plans.notifuse = await deps.notifuse
        .updatePlan({ tenantId: avant.notifuseWorkspaceSlug, plan: PROJECTION_PROVISIONNE_MAX.notifuse, hubTenantId: tenantId })
        .then((): IssueApp => 'pose')
        .catch((err: unknown): IssueApp => `refus: ${err instanceof Error ? err.message.slice(0, 120) : 'erreur'}`);
    }
  } else plans.notifuse = 'a_la_creation';

  if (avant?.prospectionProvisionedAt) {
    const r = await (deps.pousserProspection ?? pushProspectionPlan)({
      hubTenantId: tenantId,
      email,
      plan: PROJECTION_PROVISIONNE_MAX.prospection,
      planSource: 'grant_manual',
      reason: raison,
    }).catch((err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : 'erreur' }));
    plans.prospection = r.ok ? 'pose' : `refus: ${r.error.slice(0, 120)}`;
  } else plans.prospection = 'a_la_creation';

  for (const app of APPS_A_ESPACE) {
    if (!tenantHasApp(avant?.metadata, app)) {
      plans[app] = 'a_la_creation';
      continue;
    }
    const cible = PROJECTION_PROVISIONNE_MAX[app];
    if (readAppPlan(avant?.metadata, app).plan === cible && readAppPlan(avant?.metadata, app).source === 'grant_manual') {
      plans[app] = 'deja';
      continue;
    }
    const r = await (deps.pousserApp ?? setAppPlan)(db, {
      tenantId,
      app,
      plan: cible,
      planSource: 'grant_manual',
      reason: raison,
      setBy: marque.par,
    }).catch((err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : 'erreur' }));
    plans[app] = r.ok ? 'pose' : `refus: ${r.error.slice(0, 120)}`;
  }

  return { tenantId, origine: marque.origine, plans, apps };
}
