import { NextRequest, NextResponse } from 'next/server';

import { couperToutes } from '@/lib/connecteurs/coffre';
import { retourConnecteur } from '@/lib/connecteurs/porte';
import { oublierCompte } from '@/lib/tenants/membres';
import { deprovisionnerCompte } from '@/lib/apps/deprovision';
import { pushUserToApps } from '@/lib/identity/push-user';
import { deconnecterOidc } from '@/lib/oidc/deconnexion';

import { resolveActor, writeAuditLog } from '@/lib/admin/audit-log';
import { authenticateAdmin } from '@/lib/admin/authenticate';
import { prisma } from '@/lib/prisma';
import { revocationDesComptes } from '@/lib/mcp/comptes-service';
import { isTestAccount } from '@/lib/sync/test-residue';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * DELETE /api/admin/delete-tenant
 * Body: { email: string, confirm: true }
 *
 * Soft-deletes tenant rows for the given email and removes the Auth.js user
 * (cascade clears Account/Session via Prisma FK onDelete). Avant, déprovisionne les espaces du
 * compte dans chaque app (`lib/apps/deprovision.ts`) : sans ça, chaque suppression laissait des
 * orphelins chez Prospection, Notifuse et Twenty. Chaque issue est rendue dans `apps`.
 */
export async function DELETE(request: NextRequest) {
  const garde = await authenticateAdmin(request);
  if (!garde.ok) return garde.response;

  let body: { email?: string; confirm?: unknown; motif?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { email, confirm } = body;
  // Motif de la suppression, gardé à l'audit (09/11 : on ne savait plus qui avait supprimé, ni pourquoi).
  const motif = typeof body.motif === 'string' ? body.motif.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 200) : null;
  if (!email) {
    return NextResponse.json({ error: 'email required' }, { status: 400 });
  }
  if (confirm !== true) {
    return NextResponse.json(
      { error: 'Set confirm: true to proceed (destructive action)' },
      { status: 400 },
    );
  }

  // Find user (Auth.js)
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, supabaseUserId: true },
  });
  if (!user) {
    return NextResponse.json({ error: `User not found: ${email}` }, { status: 404 });
  }

  const userUuid = user.supabaseUserId;
  const actions: string[] = [];
  let apps: Awaited<ReturnType<typeof deprovisionnerCompte>> = [];
  let idsTenants: string[] = [];

  // Soft-delete tenants (only if we have a UUID bridge)
  if (userUuid) {
    // findMany conservé pour récupérer notifuseWorkspaceSlug et logger les warnings
    // de cleanup manuel downstream + lister chaque tenant ID dans l'audit response.
    // Tenants encore actifs seulement : un tenant déjà supprimé garde sa date et n'est pas
    // redéprovisionné (09/11 : un ancien tenant supprimé portait encore un espace Notifuse).
    const tenants = await prisma.tenant.findMany({
      where: { userId: userUuid, deletedAt: null },
      select: { id: true, notifuseWorkspaceSlug: true, prospectionProvisionedAt: true, metadata: true },
    });
    idsTenants = tenants.map((t) => t.id);
    apps = await deprovisionnerCompte({ email, hubUserId: userUuid, tenants });
    for (const a of apps) actions.push(`${a.ok ? '✓' : '⚠️'} ${a.app} ${a.cible} : ${a.detail}`);

    if (tenants.length === 0) {
      actions.push('No tenant row found');
    } else {
      // Perf: 1 query updateMany au lieu de N×update
      // (cf. todo/2026-05-21-fix-n1-soft-delete-tenants.md).
      // Atomicité Postgres en bonus.
      // Compte de TEST (même critère que reconcile, lib/sync/test-residue.ts) : l'organisation s'efface vraiment. Robert, 12/12 :
      // « pourquoi on a autant de workspace sur hub » — 1 210 organisations de batterie supprimées en douceur s'étaient
      // accumulées. Un compte réel garde la suppression douce (trace, jamais reprise par userId).
      const ids = tenants.map((t) => t.id);
      // Ses comptes de service sont révoqués dans la MÊME transaction (13/12 : un compte survivait à la suppression).
      if (isTestAccount(email)) {
        const [result, revoques] = await prisma.$transaction([prisma.tenant.deleteMany({ where: { id: { in: ids } } }), revocationDesComptes(prisma, ids)]);
        actions.push(`Purged ${result.count} test tenant(s), revoked ${revoques.count} service account(s)`);
      } else {
        const [result, revoques] = await prisma.$transaction([
          prisma.tenant.updateMany({ where: { id: { in: ids } }, data: { status: 'deleted', deletedAt: new Date() } }),
          revocationDesComptes(prisma, ids),
        ]);
        actions.push(`Soft-deleted ${result.count} tenant(s), revoked ${revoques.count} service account(s)`);
      }

      // Garde la trace par-tenant pour l'audit (IDs + warnings notifuse).
      for (const tenant of tenants) {
        actions.push(`  • tenant ${tenant.id}`);
      }
    }

    // Delete subscriptions linked to this UUID
    const subResult = await prisma.subscription.deleteMany({ where: { userId: userUuid } });
    if (subResult.count) actions.push(`Deleted ${subResult.count} subscription(s)`);

    // Delete profile if any
    // deleteMany : un profil absent n'est pas une erreur (delete levait, et Prisma journalisait une erreur à chaque suppression).
    const profils = await prisma.profile.deleteMany({ where: { id: userUuid } }).catch(() => ({ count: 0 }));
    if (profils.count) actions.push('Deleted profile');
  } else {
    actions.push('User has no supabaseUserId bridge — skipped tenant/sub/profile cleanup');
  }

  // Deux fois : avant, et une fois le compte parti, pour un branchement qui finissait pendant la suppression (coffre.ts, `garder`).
  const couperConnexions = async () => {
    if (!userUuid) return;
    const x = await couperToutes(prisma, userUuid, retourConnecteur()).catch(() => null);
    if (!x || x.echecs) actions.push(`⚠️ connexions extérieures : ${x ? `${x.echecs} non coupée(s)` : 'non lues, peut-être encore là'}`);
    if (x?.coupees) actions.push(`Coupé : ${x.coupees} connexion(s) extérieure(s)${x.nonConfirmees ? `, dont ${x.nonConfirmees} que le service n'a pas confirmée(s)` : ''}`);
  };
  await couperConnexions();
  const oubli = await oublierCompte(prisma, { id: user.id, email, hubUserId: userUuid ?? null, tenants: idsTenants });
  if (oubli.membres || oubli.invitations) actions.push(`Oublié : ${oubli.membres} appartenance(s), ${oubli.invitations} invitation(s)`);

  // Finally remove the Auth.js user (cascades to Account, Session, MfaCode)
  try {
    await prisma.user.delete({ where: { id: user.id } });
    actions.push('Deleted auth user');
    if (user.supabaseUserId) {
      const [propage, oidc] = await Promise.all([
        pushUserToApps({ hubUserId: user.supabaseUserId, deleted: true }),
        deconnecterOidc(user.supabaseUserId, 'compte_supprime'),
      ]);
      if (oidc === 'echec') actions.push('⚠️ OIDC : sessions non coupées chez hub-oidc (le compte supprimé ne rafraîchit plus aucun jeton : /compte rend connecte false)');
      if (propage.crm === 'held') actions.push('⚠️ CRM : retrait en attente (espace vivant ou illisible), sessions coupées ; à rejouer par `hub crm-retraits` après le correctif du CRM');
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    actions.push(`⚠️ Auth user delete failed: ${message}`);
  }

  await couperConnexions();

  // Une suppression ne passe plus sans trace (09/11 : deux comptes réels supprimés le 07/11 sans
  // qu'on puisse dire par qui). Ni adresse ni contenu : identifiants et issues par app.
  await writeAuditLog(prisma, {
    action: 'admin.tenant.delete',
    actor: request.headers ? resolveActor(request.headers, null) : 'inconnu',
    targetType: 'user',
    targetId: userUuid ?? user.id,
    payload: { apps: apps.map((a) => ({ app: a.app, ok: a.ok })), actions: actions.length, ...(motif ? { motif } : {}) },
  });

  return NextResponse.json({
    ok: true,
    email,
    user_id: userUuid ?? user.id,
    actions,
    apps,
  });
}
