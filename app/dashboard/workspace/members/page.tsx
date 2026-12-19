import { redirect } from 'next/navigation';
import { Users } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DashboardPageHeader } from '@/components/dashboard/PageHeader';
import { InviterMembres } from '@/components/workspace/InviterMembres';
import { ListeMembres, type MembreListe } from '@/components/workspace/ListeMembres';
import { fermeesIci, PAGE_ORGANISATION } from '@/lib/federation/session';
import { getCurrentUser, userUuid } from '@/lib/auth/get-user';
import { prisma } from '@/lib/prisma';
import { espaceDuCompte } from '@/lib/tenants/espace-du-compte';

export default async function WorkspaceMembersPage() {
  const user = await getCurrentUser();
  if (!user) {
    redirect('/login');
  }
  // Le layout ne rejoue pas à chaque navigation : la garde est aussi ici.
  if ((await fermeesIci(user)).some((f) => f.proprietaire)) redirect(PAGE_ORGANISATION);

  const hubUserId = userUuid(user);
  const espace = await espaceDuCompte(prisma, hubUserId);

  if (!espace) {
    return (
      <div className="flex flex-col gap-8 p-4 md:p-8 max-w-4xl mx-auto w-full">
        <DashboardPageHeader title="Membres" description="Aucun espace n'est rattaché à ce compte pour le moment." icon={Users} />
      </div>
    );
  }

  // Tenant_members est l'unique source : le propriétaire, puis les membres vivants, par date d'arrivée.
  const tenant = await prisma.tenant.findUnique({ where: { id: espace.tenantId }, select: { userId: true, createdAt: true } });
  const lignes = await prisma.tenantMember.findMany({
    where: { tenantId: espace.tenantId, deletedAt: null },
    orderBy: { joinedAt: 'asc' },
    select: { userId: true, role: true, origine: true, joinedAt: true },
  });
  const ids = Array.from(new Set([tenant?.userId ?? '', ...lignes.map((l) => l.userId)].filter(Boolean)));
  const comptes = await prisma.user.findMany({ where: { supabaseUserId: { in: ids } }, select: { supabaseUserId: true, email: true } });
  const email = (id: string) => comptes.find((c) => c.supabaseUserId === id)?.email ?? 'compte inconnu';

  const membres: MembreListe[] = [
    // Le propriétaire est là depuis la création de l'organisation (16/12 : une date fictive affichait « depuis le 01/01/1970 »).
    ...(tenant ? [{ email: email(tenant.userId), role: 'owner' as const, origine: null, depuis: tenant.createdAt.toISOString() }] : []),
    ...lignes
      .filter((l) => l.userId !== tenant?.userId)
      .map((l) => ({ email: email(l.userId), role: (l.role === 'admin' ? 'admin' : 'member') as 'admin' | 'member', origine: l.origine, depuis: l.joinedAt.toISOString() })),
  ];

  const peutInviter = espace.role === 'owner' || espace.role === 'admin';

  return (
    <div className="flex flex-col gap-8 p-4 md:p-8 max-w-4xl mx-auto w-full">
      <DashboardPageHeader
        title="Membres"
        description={
          <>
            Les personnes qui agissent dans <strong>{espace.nom}</strong>.
          </>
        }
        icon={Users}
      />

      <Card>
        <CardHeader>
          <CardTitle>Membres de l&apos;espace</CardTitle>
          <CardDescription>
            {membres.length} personne{membres.length > 1 ? 's' : ''}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          <ListeMembres membres={membres} />
          {peutInviter && (
            <div className="border-t pt-6">
              <h2 className="mb-3 text-sm font-medium">Inviter</h2>
              <InviterMembres tenantId={espace.tenantId} />
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
