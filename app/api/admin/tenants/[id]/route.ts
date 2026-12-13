// DELETE /api/admin/tenants/[id] : retire un tenant SANS utilisateur (restes de tests d'avril 2026).
//
// Body : { confirm: true }
//
// Body : { confirm: true, espace_vide: true } : retire l'ESPACE PERSONNEL resté vide d'un compte qui vit déjà dans
// une organisation (09/12 : la migration VER-279 du 29/11 a créé un espace à chacun ; pour Henri d'ASD, cet espace vide
// suffisait à fermer le SSO de son organisation, `autre_organisation`). Le compte, ses organisations et ses apps restent.
// Refus (409) dès que l'espace porte quelque chose : membre tiers, app provisionnée, accès d'app, fournisseur SSO, type
// organisation, ou si le compte n'a pas d'autre organisation vivante (il ne resterait de nulle part).
//
// `delete-tenant` passe par l'email du compte : un tenant orphelin n'a aucun chemin. Celui-ci refuse
// (409) dès qu'un compte, un membre ou un abonnement y est rattaché, quel qu'il soit : pour ceux-là,
// `delete-tenant` et son push vers les apps restent le seul chemin. Soft-delete tracé dans l'audit.
//
// Auth : authenticateAdmin (session admin ou x-admin-secret).

import { NextRequest, NextResponse } from 'next/server';

import { auth } from '@/auth';
import { resolveActor, writeAuditLog } from '@/lib/admin/audit-log';
import { authenticateAdmin } from '@/lib/admin/authenticate';
import { prisma } from '@/lib/prisma';
import { revocationDesComptes } from '@/lib/mcp/comptes-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const garde = await authenticateAdmin(request);
  if (!garde.ok) return garde.response;

  const body = (await request.json().catch(() => null)) as { confirm?: unknown; espace_vide?: unknown } | null;
  if (body?.confirm !== true) {
    return NextResponse.json({ error: 'Set confirm: true to proceed' }, { status: 400 });
  }

  const { id } = await params;
  const tenant = await prisma.tenant.findUnique({
    where: { id },
    select: { id: true, name: true, userId: true, status: true, notifuseWorkspaceSlug: true, prospectionProvisionedAt: true },
  });
  if (!tenant) return NextResponse.json({ error: 'tenant_not_found' }, { status: 404 });
  if (tenant.status === 'deleted') return NextResponse.json({ ok: true, already_deleted: true });
  if (body?.espace_vide === true) return retirerEspaceVide(request, tenant);

  const [user, members, subscriptions] = await Promise.all([
    prisma.user.findUnique({ where: { supabaseUserId: tenant.userId }, select: { id: true } }),
    prisma.tenantMember.count({ where: { tenantId: id, deletedAt: null } }),
    prisma.subscription.count({ where: { userId: tenant.userId } }),
  ]);
  if (user || members > 0 || subscriptions > 0) {
    return NextResponse.json(
      { error: 'tenant_not_orphan', has_user: Boolean(user), members, subscriptions },
      { status: 409 },
    );
  }

  await prisma.$transaction([prisma.tenant.update({ where: { id: id }, data: { status: 'deleted', deletedAt: new Date() } }), revocationDesComptes(prisma, [id])]);
  await writeAuditLog(prisma, {
    action: 'admin.tenant.delete_orphan',
    actor: resolveActor(request.headers, (await auth())?.user?.email),
    targetType: 'tenant',
    targetId: id,
    payload: { name: tenant.name },
  });
  return NextResponse.json({ ok: true, tenant_id: id, name: tenant.name });
}

type EspaceLu = { id: string; name: string; userId: string; notifuseWorkspaceSlug: string | null; prospectionProvisionedAt: Date | null };

/** Ce qui fait qu'un espace personnel n'est PAS vide ; liste vide = on peut le retirer. */
async function cequiLeRetient(t: EspaceLu): Promise<string[]> {
  const [user, tiers, acces, orga, idp, ailleurs] = await Promise.all([
    prisma.user.findUnique({ where: { supabaseUserId: t.userId }, select: { id: true } }),
    prisma.tenantMember.count({ where: { tenantId: t.id, deletedAt: null, NOT: { userId: t.userId } } }),
    prisma.organisationAcces.count({ where: { tenantId: t.id, retireLe: null } }),
    prisma.organisation.findUnique({ where: { tenantId: t.id }, select: { type: true } }),
    prisma.tenantIdp.findUnique({ where: { tenantId: t.id }, select: { tenantId: true } }),
    prisma.tenantMember.findMany({ where: { userId: t.userId, deletedAt: null, NOT: { tenantId: t.id } }, select: { tenantId: true } }),
  ]);
  const vivantes = ailleurs.length
    ? await prisma.tenant.count({ where: { id: { in: ailleurs.map((m) => m.tenantId) }, deletedAt: null } })
    : 0;
  const r: string[] = [];
  if (!user) r.push('pas_de_compte');
  if (tiers > 0) r.push('membres');
  if (t.notifuseWorkspaceSlug) r.push('espace_notifuse');
  if (t.prospectionProvisionedAt) r.push('prospection');
  if (acces > 0) r.push('acces_apps');
  if (orga?.type === 'organisation') r.push('organisation');
  if (idp) r.push('fournisseur_sso');
  if (vivantes === 0) r.push('aucune_autre_organisation');
  return r;
}

async function retirerEspaceVide(request: NextRequest, t: EspaceLu) {
  const motifs = await cequiLeRetient(t);
  if (motifs.length) return NextResponse.json({ error: 'espace_non_vide', motifs }, { status: 409 });
  await prisma.$transaction([prisma.tenant.update({ where: { id: t.id }, data: { status: 'deleted', deletedAt: new Date() } }), revocationDesComptes(prisma, [t.id])]);
  await writeAuditLog(prisma, {
    action: 'admin.tenant.delete_personal_empty',
    actor: resolveActor(request.headers, (await auth())?.user?.email),
    targetType: 'tenant',
    targetId: t.id,
    payload: { name: t.name, hub_user_id: t.userId },
  });
  return NextResponse.json({ ok: true, tenant_id: t.id, name: t.name, mode: 'espace_vide' });
}
