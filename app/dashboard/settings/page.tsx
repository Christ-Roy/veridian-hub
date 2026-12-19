import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Separator } from '@/components/ui/separator';
import NameForm from '@/components/ui/AccountForms/NameForm';
import EmailForm from '@/components/ui/AccountForms/EmailForm';
import AdressesForm from '@/components/ui/AccountForms/AdressesForm';
import FederationForm from '@/components/ui/AccountForms/FederationForm';
import PasswordForm from '@/components/ui/AccountForms/PasswordForm';
import ConnectedProvidersList from '@/components/account/ConnectedProvidersList';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { DashboardPageHeader } from '@/components/dashboard/PageHeader';
import { NomOrganisationForm } from "./NomOrganisationForm";
import { SupprimerCompte } from "./SupprimerCompte";
import { espaceDuCompte } from "@/lib/tenants/espace-du-compte";
import { Settings } from 'lucide-react';
import { getCurrentUser, userUuid } from '@/lib/auth/get-user';
import { prisma } from '@/lib/prisma';

export default async function SettingsPage() {
  const user = await getCurrentUser();
  if (!user) {
    redirect('/login');
  }

  // Fetch user complet pour name + createdAt + emailVerified
  const dbUser = await prisma.user.findUnique({
    where: { id: user.id },
    select: { createdAt: true, emailVerified: true, name: true },
  });
  // CASA 2.4.1 : le formulaire demande l'ancien mot de passe seulement si le compte en a un (sinon : login Google seul).
  const motDePasseCompte = await prisma.account.findFirst({
    where: { userId: user.id, provider: 'credentials' },
    select: { access_token: true },
  });

  // Récupérer le tenant principal
  const tenant = await prisma.tenant.findFirst({
    where: { userId: userUuid(user), deletedAt: null },
    select: {
      id: true,
      notifuseWorkspaceSlug: true,
      notifuseUserEmail: true,
    },
  });

  // Espace où ce compte agit : propriétaire ou membre (tenant_members). Le renommage est réservé au propriétaire.
  const espace = await espaceDuCompte(prisma, userUuid(user));

  return (
    <div className="flex flex-col gap-8 p-6 md:p-10 max-w-3xl mx-auto w-full">
      <DashboardPageHeader
        title="Paramètres"
        description="Gérez votre compte et vos préférences"
        icon={Settings}
      />

      <div className="flex flex-col gap-5">
        {/* Profile Settings */}
        {/* Chaque formulaire porte sa carte : imbriquées, elles retiraient 50 px aux champs. */}
        <NameForm userName={dbUser?.name ?? user.name ?? ''} />
        <EmailForm userEmail={user.email ?? ''} />
        <AdressesForm />
        <FederationForm />

        {/* Security Settings */}
        <Card>
          <CardHeader>
            <CardTitle>Sécurité</CardTitle>
            <CardDescription>
              Modifiez votre mot de passe
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <PasswordForm aUnMotDePasse={Boolean(motDePasseCompte?.access_token)} />
            <Separator />
            <p className="text-sm text-muted-foreground">
              Validation par email à la connexion, déconnexion de tous vos appareils :{' '}
              <Link href="/dashboard/settings/security" className="text-primary hover:underline">
                Sécurité du compte
              </Link>
            </p>
          </CardContent>
        </Card>

        {/* Connected providers (OAuth + Credentials) */}
        <Card>
          <CardHeader>
            <CardTitle>Méthodes de connexion</CardTitle>
            <CardDescription>
              Gérez les providers OAuth et les identifiants associés à votre compte.
              Au moins une méthode de connexion doit rester active.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ConnectedProvidersList />
          </CardContent>
        </Card>

        {/* Nom de l'espace */}
        {espace && (
          <Card>
            <CardHeader>
              <CardTitle>Votre espace</CardTitle>
              <CardDescription>
                Choisissez le nom de votre espace Veridian.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <NomOrganisationForm
                tenantId={espace.tenantId}
                currentName={espace.nom}
                canRename={espace.role === 'owner'}
              />
            </CardContent>
          </Card>
        )}

        {/* Services actifs */}
        {tenant && (
          <Card>
            <CardHeader>
              <CardTitle>Vos services</CardTitle>
              <CardDescription>
                Les applications Veridian activées sur votre compte
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {tenant.notifuseWorkspaceSlug && (
                <div className="rounded-lg border p-4">
                  <div className="flex items-center gap-2">
                    <h3 className="font-semibold">Veridian Mail</h3>
                    <Badge variant="success" className="ml-auto">
                      Actif
                    </Badge>
                  </div>
                  <p className="text-sm text-muted-foreground mt-1">
                    Vos emails et campagnes, prêts à l&apos;emploi.
                  </p>
                </div>
              )}

              {!tenant.notifuseWorkspaceSlug && (
                <div className="text-center py-6 text-muted-foreground">
                  <p>Aucun service activé pour l&apos;instant</p>
                  <p className="text-sm mt-2">
                    Rendez-vous sur votre{' '}
                    <a href="/dashboard" className="text-primary hover:underline">
                      tableau de bord
                    </a>{' '}
                    pour activer votre premier service.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* Account Info */}
        <Card>
          <CardHeader>
            <CardTitle>Informations du compte</CardTitle>
            <CardDescription>
              Consultez les détails de votre compte
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Email vérifié</span>
              <span className={dbUser?.emailVerified ? 'text-success' : 'text-warning'}>
                {dbUser?.emailVerified ? 'Vérifié' : 'Non vérifié'}
              </span>
            </div>
            <Separator />
            <div className="flex justify-between">
              <span className="text-muted-foreground">Membre depuis</span>
              <span>
                {dbUser?.createdAt
                  ? new Date(dbUser.createdAt).toLocaleDateString('fr-FR')
                  : '—'}
              </span>
            </div>
          </CardContent>
        </Card>

        {/* Danger Zone (VER-291 : ancre publique /dashboard/settings#supprimer, citée par la politique de confidentialité) */}
        <Card className="border-destructive" id="supprimer">
          <CardHeader>
            <CardTitle className="text-destructive">Zone de danger</CardTitle>
            <CardDescription>
              Actions irréversibles
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground mb-4">
              Supprime votre compte et vos organisations, et révoque chaque
              accès que vous avez donné (Google, Microsoft, Gmail, services
              reliés). Vous pouvez aussi retirer l&apos;accès de Veridian
              depuis{' '}
              <a href="https://myaccount.google.com/permissions" className="text-primary underline" target="_blank" rel="noopener noreferrer">
                votre compte Google
              </a>{' '}
              ou{' '}
              <a href="https://myapps.microsoft.com" className="text-primary underline" target="_blank" rel="noopener noreferrer">
                votre compte Microsoft
              </a>
              .
            </p>
            <SupprimerCompte email={user.email ?? ''} />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
