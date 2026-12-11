/**
 * Academy (e-learning, `academy.app.veridian.site`) : espace par utilisateur, même contrat que le CRM
 * (`lib/apps/espace-app.ts`). Réservée le 22/11, ouverte à tout compte depuis le 29/11 (VER-279) : l'espace naît à la première
 * ouverture ; seule une coupure explicite la ferme (`hub app-access … --enabled false`).
 */
import type { PrismaClient } from '@prisma/client';

import { ensureAppWorkspace, ESPACE_APPS, type EspaceProvisionResult } from '@/lib/apps/espace-app';

export function ensureAcademyWorkspace(
  db: Pick<PrismaClient, 'tenant' | 'tenantApp' | 'tenantTrial' | 'subscription' | '$executeRaw'>,
  user: { hubUserId: string; email: string; name?: string | null },
  opts: { actorEmail?: string | null; env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch } = {},
): Promise<EspaceProvisionResult> {
  return ensureAppWorkspace(ESPACE_APPS.academy, db, user, opts);
}
