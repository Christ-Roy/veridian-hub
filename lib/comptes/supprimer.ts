/**
 * Supprimer un compte et tout ce qui en dépend (VER-291) : par l'admin (`hub delete-tenant`) ou par la personne elle-même (Réglages,
 * « Supprimer mon compte »). Un seul chemin, une seule liste d'actions, une trace d'audit à chaque fois.
 *
 * Dans l'ordre : espaces déprovisionnés dans chaque app, connexions aux fournisseurs révoquées et effacées, organisations supprimées (en
 * douceur pour un vrai compte, pour de bon pour un compte de test), comptes de service révoqués, abonnements et profil retirés, connexions
 * extérieures coupées, appartenances oubliées, Gmail révoqué, utilisateur supprimé (comptes et sessions en cascade), apps et sessions OIDC
 * prévenues.
 */
import { couperToutes } from '@/lib/connecteurs/coffre';
import { retourConnecteur } from '@/lib/connecteurs/porte';
import { oublierCompte } from '@/lib/tenants/membres';
import { deprovisionnerCompte } from '@/lib/apps/deprovision';
import { couperTousLesFournisseurs } from '@/lib/fournisseurs/couper';
import { pushUserToApps } from '@/lib/identity/push-user';
import { MAIL_PROVIDER } from '@/lib/mail/gmail-oauth';
import { revoquerGmail } from '@/lib/mail/revoquer-gmail';
import { deconnecterOidc } from '@/lib/oidc/deconnexion';
import { writeAuditLog } from '@/lib/admin/audit-log';
import { prisma } from '@/lib/prisma';
import { revocationDesComptes } from '@/lib/mcp/comptes-service';
import { isTestAccount } from '@/lib/sync/test-residue';

export type Suppression = { userId: string; actions: string[]; apps: Awaited<ReturnType<typeof deprovisionnerCompte>> };

export async function supprimerCompte(i: {
  user: { id: string; supabaseUserId: string | null };
  email: string;
  acteur: string;
  /** `admin.tenant.delete` (hub delete-tenant) ou `compte.supprime` (la personne elle-même). */
  action: 'admin.tenant.delete' | 'compte.supprime';
  motif?: string | null;
}): Promise<Suppression> {
  const { user, email, motif } = i;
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
    // VER-291 : les connexions Google/Microsoft de ses organisations sont révoquées chez le fournisseur et effacées (coffre compris).
    const coupures = await Promise.resolve().then(() => couperTousLesFournisseurs(prisma, idsTenants)).catch(() => null);
    if (!coupures) actions.push('⚠️ fournisseurs : connexions non lues, peut-être encore là');
    else if (coupures.length) actions.push(`Coupé : ${coupures.reduce((n, c) => n + c.effacees, 0)} connexion(s) fournisseur (${coupures.map((c) => c.revocation).join(', ')})`);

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

  // Gmail du Mail Gateway : révoqué chez Google avant que la suppression du compte efface la ligne.
  const gmail = await Promise.resolve()
    .then(() => prisma.account.findMany({ where: { userId: user.id, provider: { in: [MAIL_PROVIDER, 'google'] }, refresh_token: { not: null } }, select: { provider: true, providerAccountId: true, refresh_token: true } }))
    .catch(() => []);
  for (const g of gmail) actions.push(`Gmail : révocation ${(await revoquerGmail(g)) ? 'faite' : 'non confirmée'}`);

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
    action: i.action,
    actor: i.acteur,
    targetType: 'user',
    targetId: userUuid ?? user.id,
    payload: { apps: apps.map((a) => ({ app: a.app, ok: a.ok })), actions: actions.length, ...(motif ? { motif } : {}) },
  });
  return { userId: userUuid ?? user.id, actions, apps };
}

export type Obstacle = { raison: 'abonnement_actif' } | { raison: 'organisation_partagee'; organisations: string[] };

/**
 * Ce qui empêche une personne de supprimer SEULE son compte : un abonnement Stripe en cours (à résilier d'abord, sinon il continuerait
 * d'être prélevé), ou une organisation dont elle est propriétaire et qui a d'autres membres (ils la perdraient). Rien : null.
 */
export async function obstacleSuppression(hubUserId: string | null): Promise<Obstacle | null> {
  if (!hubUserId) return null;
  const abonnement = await prisma.subscription.findFirst({
    where: { userId: hubUserId, stripeSubscriptionId: { not: null }, status: { in: ['trialing', 'active', 'past_due', 'unpaid'] } },
    select: { id: true },
  });
  if (abonnement) return { raison: 'abonnement_actif' };
  const possedees = await prisma.tenant.findMany({ where: { userId: hubUserId, deletedAt: null }, select: { id: true, name: true } });
  if (!possedees.length) return null;
  const autres = await prisma.tenantMember.findMany({
    where: { tenantId: { in: possedees.map((t) => t.id) }, userId: { not: hubUserId }, deletedAt: null },
    select: { tenantId: true },
    distinct: ['tenantId'],
  });
  const ids = new Set(autres.map((m) => m.tenantId));
  const partagees = possedees.filter((t) => ids.has(t.id));
  return partagees.length ? { raison: 'organisation_partagee', organisations: partagees.map((t) => t.name) } : null;
}
