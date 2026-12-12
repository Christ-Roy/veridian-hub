import type { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';

import { authenticateAdmin } from '@/lib/admin/authenticate';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/admin/list-tenants
 * Les organisations VIVANTES, avec leur compte et leurs services. `?avec_supprimees=1` ajoute les supprimées.
 * Pourquoi (Robert, 12/12 : « pourquoi on a autant de workspace sur hub, je trouve ça aberrant ») : la liste rendait aussi
 * les organisations supprimées (suppression douce), 1 231 sur 1 269, presque toutes des restes de la batterie.
 */
export async function GET(request: NextRequest) {
  const garde = await authenticateAdmin(request);
  if (!garde.ok) return garde.response;

  const avecSupprimees = request.nextUrl?.searchParams.get('avec_supprimees') === '1';
  const vivantes: Prisma.TenantWhereInput = { deletedAt: null, NOT: { status: 'deleted' } };
  const [tenants, supprimees] = await Promise.all([
    prisma.tenant.findMany({ ...(avecSupprimees ? {} : { where: vivantes }), orderBy: { createdAt: 'desc' } }),
    prisma.tenant.count({ where: { OR: [{ deletedAt: { not: null } }, { status: 'deleted' }] } }),
  ]);

  // Build email map (User.supabaseUserId → email/createdAt)
  const userUuids = Array.from(
    new Set(tenants.map((t) => t.userId).filter(Boolean) as string[]),
  );
  const users = userUuids.length
    ? await prisma.user.findMany({
        where: { supabaseUserId: { in: userUuids } },
        select: { supabaseUserId: true, email: true, createdAt: true },
      })
    : [];
  const userMap = new Map(
    users.map((u) => [u.supabaseUserId!, { email: u.email, created_at: u.createdAt }]),
  );

  const result = tenants.map((t) => {
    const meta = (t.metadata as Record<string, unknown> | null) ?? {};
    return {
      tenant_id: t.id,
      user_id: t.userId,
      email: userMap.get(t.userId)?.email ?? 'unknown',
      user_created: userMap.get(t.userId)?.created_at ?? null,
      name: t.name,
      status: t.status,
      plan: t.prospectionPlan ?? 'freemium',
      trial_ends_at: t.trialEndsAt,
      services: {
        prospection: {
          provisioned: !!t.prospectionProvisionedAt,
          provisioned_at: t.prospectionProvisionedAt,
          plan: t.prospectionPlan,
        },
        notifuse: {
          provisioned: !!t.notifuseWorkspaceSlug,
          workspace_id: t.notifuseWorkspaceSlug,
          // Source de vérité : colonne typée `notifuse_plan` (2026-05-18).
          // Fallback metadata.notifuse_plan pour la rétrocompat le temps que
          // tous les tenants migrent.
          plan:
            t.notifusePlan ??
            (typeof meta.notifuse_plan === 'string' ? meta.notifuse_plan : null),
          plan_source:
            typeof meta.notifuse_plan_source === 'string' ? meta.notifuse_plan_source : null,
          suspended_at:
            typeof meta.notifuse_suspended_at === 'string' ? meta.notifuse_suspended_at : null,
          suspended_reason:
            typeof meta.notifuse_suspended_reason === 'string'
              ? meta.notifuse_suspended_reason
              : null,
          deleted_at:
            typeof meta.notifuse_deleted_at === 'string' ? meta.notifuse_deleted_at : null,
        },
      },
      created_at: t.createdAt,
    };
  });

  return NextResponse.json({
    total: result.length,
    supprimees,
    tenants: result,
  });
}
