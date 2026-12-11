import { redirect } from 'next/navigation';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { DashboardPageHeader } from '@/components/dashboard/PageHeader';
import { FileText } from 'lucide-react';
import { StripePortalButton } from './StripePortalButton';
import { BillingStatusAlert } from './BillingStatusAlert';
import { SubscriptionCard, type SubscriptionView } from './SubscriptionCard';
import { RecentInvoicesCard } from './RecentInvoicesCard';
import { fermeesIci, PAGE_ORGANISATION } from '@/lib/federation/session';
import { getCurrentUser, userUuid } from '@/lib/auth/get-user';
import { prisma } from '@/lib/prisma';
import { getRecentInvoices } from '@/lib/stripe/invoices';
import { PricingGrid } from '@/components/pricing/PricingGrid';
import { getPublicPricingSections } from '@/lib/pricing/helpers';
import { estProvisionneMax } from '@/lib/plans/provisionne';

export default async function BillingPage() {
  const user = await getCurrentUser();
  if (!user) {
    redirect('/login');
  }
  // Le layout ne rejoue pas à chaque navigation : la garde est aussi ici.
  if ((await fermeesIci(user)).some((f) => f.proprietaire)) redirect(PAGE_ORGANISATION);

  // Toutes les subscriptions du user (pas seulement active/trialing) — il faut
  // pouvoir afficher l'état d'une sub `canceled` / `past_due`.
  const subscriptions = await prisma.subscription.findMany({
    where: { userId: userUuid(user) },
    orderBy: { createdAt: 'desc' },
    include: {
      price: {
        include: { product: true },
      },
    },
  });

  // Customer Stripe (pour lister factures). On lit le 1er id non-null dispose
  // sur les subscriptions du user — meme Customer pour toutes les subs en
  // pratique.
  const stripeCustomerId =
    subscriptions.find((s) => s.stripeCustomerId)?.stripeCustomerId ?? null;
  const invoices = await getRecentInvoices(stripeCustomerId, 3);

  // Subscription "vivante" prioritaire ; à défaut la plus récente (utile pour
  // montrer un état `canceled` avec son CTA réactiver).
  const liveSubscription = subscriptions.find((s) =>
    ['trialing', 'active', 'past_due'].includes(s.status)
  );
  const subscription = liveSubscription || subscriptions[0] || null;

  // Sérialisation pour la carte d'affichage : on résout BigInt (montant) et
  // Date côté serveur — `SubscriptionCard` ne touche ni Prisma ni Stripe.
  const subscriptionView: SubscriptionView | null = subscription
    ? {
        status: subscription.status,
        planName:
          subscription.price?.product?.name ??
          subscription.planName ??
          'Abonnement',
        unitAmount: subscription.price?.unitAmount
          ? Number(subscription.price.unitAmount)
          : 0,
        currency: subscription.price?.currency ?? 'EUR',
        interval: subscription.price?.interval ?? null,
        currentPeriodEnd:
          subscription.currentPeriodEnd?.toISOString() ?? null,
        trialEnd: subscription.trialEnd?.toISOString() ?? null,
        // Annulation : `cancelAt` si programmée, sinon `currentPeriodEnd`
        // quand la sub est déjà `canceled` (= jusqu'à quand l'accès reste).
        cancelAt:
          subscription.cancelAt?.toISOString() ??
          (subscription.status === 'canceled'
            ? subscription.currentPeriodEnd?.toISOString() ?? null
            : null),
      }
    : null;

  // Compte provisionné par Robert (VER-279, 29/11 : « il doit etre en max ») : tout est ouvert et offert. Ni grille de prix,
  // ni essai, ni « pas encore d'abonnement » : la page dit ce qu'il a. Un abonnement Stripe vivant garde son affichage.
  const espace = await prisma.tenant.findFirst({ where: { userId: userUuid(user), deletedAt: null }, select: { metadata: true }, orderBy: { createdAt: 'asc' } });
  const offert = !liveSubscription && estProvisionneMax(espace?.metadata);

  // Catalogue de plans publics (mêmes données que veridian.site/plateforme),
  // affiché directement dans Facturation pour un user déjà connecté.
  const sections = getPublicPricingSections();

  return (
    <div className="flex flex-col gap-8 p-4 md:p-8 max-w-4xl mx-auto w-full">
      <DashboardPageHeader
        title="Facturation"
        description="Gère ton abonnement et tes moyens de paiement"
        icon={FileText}
      />

      {/* Alerte de tête de page : dunning (past_due) ou annulation (canceled).
          Rend `null` pour les états sains. */}
      {subscription && <BillingStatusAlert status={subscription.status} />}

      <div className="grid gap-6">
        {offert && (
          <Card data-plan-offert="provisionne_max">
            <CardHeader>
              <CardTitle>Veridian Max, offert</CardTitle>
              <CardDescription>Votre compte a tout Veridian, sans limite et sans rien à payer.</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                Toutes les apps sont ouvertes au niveau le plus haut. Aucune carte bancaire, aucune échéance.
              </p>
            </CardContent>
          </Card>
        )}
        {/* Carte plan actuel */}
        {!offert && (
        <Card>
          <CardHeader>
            <CardTitle>Mon abonnement</CardTitle>
            <CardDescription>
              {subscriptionView
                ? 'Le détail de ta formule Veridian.'
                : 'Tu n’as pas encore d’abonnement actif.'}
            </CardDescription>
          </CardHeader>
          {subscriptionView ? (
            <SubscriptionCard subscription={subscriptionView} />
          ) : (
            <CardContent>
              <p className="text-sm text-muted-foreground">
                Choisissez une formule ci-dessous pour profiter de toutes les
                fonctionnalités Veridian. Sans engagement.
              </p>
            </CardContent>
          )}
        </Card>
        )}

        {/* Grille de plans — affichée directement ici (user connecté). Le clic
            sur une formule ouvre le checkout Stripe sans quitter l'espace. */}
        {!offert && (
        <Card>
          <CardHeader>
            <CardTitle>
              {subscriptionView ? 'Changer de formule' : 'Choisir une formule'}
            </CardTitle>
            <CardDescription>
              Toutes les formules sont sans engagement, résiliables à tout moment.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <PricingGrid
              bundles={sections.bundles}
              notifuse={sections.notifuse}
              prospection={sections.prospection}
              isAuthenticated
              successRedirect="/dashboard/billing"
            />
          </CardContent>
        </Card>
        )}

        {/* Portail Stripe — visible dès qu'une subscription existe (même
            canceled : permet de récupérer ses factures). */}
        {subscription && (
          <Card>
            <CardHeader>
              <CardTitle>Gérer mon abonnement</CardTitle>
              <CardDescription>
                Mets à jour ta carte, télécharge tes factures ou résilie ton
                abonnement.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col gap-3">
                <p className="text-sm text-muted-foreground">
                  Tout est géré en toute sécurité par Stripe.
                </p>
                <StripePortalButton label="Gérer mon abonnement" />
              </div>
            </CardContent>
          </Card>
        )}

        {/* Factures recentes (rend null si liste vide) */}
        <RecentInvoicesCard invoices={invoices} />

        {/* Note de réassurance : rien à payer pour un compte offert, donc rien sur Stripe. */}
        {!offert && (
        <Card className="bg-muted/50 border-muted">
          <CardContent className="p-4">
            <p className="text-sm text-muted-foreground">
              La facturation est gérée de façon sécurisée par Stripe. Tu peux
              modifier ton moyen de paiement, consulter tes factures et gérer ton
              abonnement depuis le portail client.
            </p>
          </CardContent>
        </Card>
        )}
      </div>
    </div>
  );
}
