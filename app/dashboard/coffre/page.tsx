// /dashboard/coffre : les secrets de l'organisation active (VER-284). Une liste sans valeur ; les valeurs ne se montrent jamais après la saisie.
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { KeyRoundIcon } from 'lucide-react';

import { auth } from '@/auth';
import { DashboardPageHeader } from '@/components/dashboard/PageHeader';
import { Card } from '@/components/ui/card';
import { getCurrentUser, userUuid } from '@/lib/auth/get-user';
import { portsParDefaut } from '@/lib/coffre/magasin-prisma';
import { lister } from '@/lib/coffre/service';
import { preuveDeSession } from '@/lib/federation/obligation';
import { prisma } from '@/lib/prisma';
import { COOKIE_ACTIF, organisationActive } from '@/lib/tenants/actif';

import { Coffre } from './Coffre';

export const dynamic = 'force-dynamic';

export default async function PageCoffre() {
  const session = await auth();
  const user = session ? await getCurrentUser() : null;
  if (!user) redirect('/login?callbackUrl=/dashboard/coffre');
  const preuve = preuveDeSession(session);
  const moi = userUuid(user);
  const active = await organisationActive(prisma, moi, preuve, (await cookies()).get(COOKIE_ACTIF)?.value);
  if (!active) {
    return (
      <div className="mx-auto max-w-2xl p-6">
        <DashboardPageHeader title="Coffre" icon={KeyRoundIcon} description="Les clés et jetons de votre organisation, rangés en un seul endroit." />
        <Card className="mt-6 p-6 text-sm">Choisissez l&apos;organisation dont vous voulez voir le coffre dans <a className="underline" href="/dashboard/organisation">Organisation</a>.</Card>
      </div>
    );
  }
  const p = portsParDefaut();
  const role = await p.espaces.role(active, moi);
  if (!role) redirect('/dashboard/organisation');
  const secrets = await lister(p, active);
  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
      <DashboardPageHeader title="Coffre" icon={KeyRoundIcon} description="Les clés et jetons de votre organisation, rangés en un seul endroit. Chiffrés, jamais réaffichés." />
      <Coffre tenantId={active} role={role} secrets={secrets} />
    </div>
  );
}
