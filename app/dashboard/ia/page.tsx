// /dashboard/ia : « Connecter Claude » d'abord (VER-278, la seule entrée IA : l'abonnement de l'utilisateur fait répondre
// l'assistant de ses apps), la clé d'API en option repliée ; puis relier un assistant externe (Claude, ChatGPT, Cursor…) à
// toutes les apps par la porte MCP. Adresse stable, parcours des apps fixé au contrat (CONTRAT-HUB §5.24.2) :
// `?connecter=claude&app=<app>&retour=<url>` (rien ne part avant le clic), `?cle=1` (clé d'API dépliée).
import { redirect } from 'next/navigation';

import { BotIcon } from 'lucide-react';

import { auth } from '@/auth';
import { Card } from '@/components/ui/card';
import { DashboardPageHeader } from '@/components/dashboard/PageHeader';
import { parseNext } from '@/lib/auth/bounce-next';
import { adresseAtelierDuTenant, FOURNISSEUR_ABONNEMENT, premierEspaceOuvert } from '@/lib/ia/atelier';
import { etatAtelier } from '@/lib/ia/atelier-dispatch';
import { branchementsDe } from '@/lib/ia/branchements';
import { appsDe, espacesDe } from '@/lib/mcp/catalogue';
import { connexionsActives } from '@/lib/mcp/connexions';
import { getEnabledGatedApps } from '@/lib/tenant-apps';
import { liensInstallation } from '@/lib/mcp/liens-installation';
import { preuveDeSession } from '@/lib/federation/obligation';
import { prisma } from '@/lib/prisma';

import { ConnexionsIa } from './ConnexionsIa';
import { ConnecterClaude, type EtatClaude } from './ConnecterClaude';
import { MonIa } from './MonIa';
import { ongletDepuisUrl } from './onglets';
import { OngletsIa } from './OngletsIa';
import { PanneauCli } from './PanneauCli';
import { PanneauKit } from './PanneauKit';
import { PanneauMcp } from './PanneauMcp';

export const dynamic = 'force-dynamic';

const NOMS_APPS: Record<string, string> = { crm: 'Le CRM', twenty: 'Le CRM', academy: 'Academy', builder: 'Veridian Builder', notifuse: 'Mail', prospection: 'Atlas', analytics: 'Analytics' };

// `?tenant=<hub_tenant_id>` (lien « Mon IA » des apps) : l'espace montré, s'il est à l'utilisateur ; sinon le premier ouvert.
// `?onglet=mcp|cli|kit` : l'onglet des branchements externes (MCP, terminal ou kit agent).
type Params = { connecter?: string | string[]; app?: string | string[]; retour?: string | string[]; cle?: string | string[]; tenant?: string | string[]; onglet?: string | string[] };
const un = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

// Props requises (contrainte PageProps de Next) : un paramètre facultatif ou une valeur par défaut fait échouer le build.
export default async function AssistantsIaPage(props: { searchParams: Promise<Params> }) {
  const params = (await props.searchParams) ?? {};
  const session = await auth();
  if (!session?.user?.id) redirect('/login?callbackUrl=/dashboard/ia');
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { supabaseUserId: true } });
  if (!user) redirect('/login');
  const connexions = user.supabaseUserId ? await connexionsActives(prisma, user.supabaseUserId) : [];
  const hubUserId = user.supabaseUserId;
  const preuve = preuveDeSession(session);
  const [branchements, espaces, activations, ouvertes, appsPorte] = hubUserId
    ? await Promise.all([
        branchementsDe(prisma, hubUserId),
        espacesDe(prisma, hubUserId, preuve),
        prisma.iaActivation.findMany({ where: { hubUserId }, select: { app: true, tenantId: true, enabled: true } }),
        getEnabledGatedApps(prisma, hubUserId),
        appsDe(prisma, hubUserId, preuve),
      ])
    : [[], [], [], new Set<string>(), []];
  // L'assistant n'est proposé que dans une app ouverte pour ce compte, et seulement pour les espaces
  // qui y existent : Academy pour tous ses espaces, le CRM pour ceux qui ont un workspace Twenty.
  const metas = espaces.length
    ? await prisma.tenant.findMany({ where: { id: { in: espaces.map((e) => e.id) } }, select: { id: true, metadata: true } })
    : [];
  const avecCrm = metas
    .filter((t) => typeof (t.metadata as { crm?: { workspace_id?: unknown } } | null)?.crm?.workspace_id === 'string')
    .map((t) => t.id);
  const espacesParApp: Record<string, string[]> = {};
  if (ouvertes.has('academy')) espacesParApp.academy = espaces.map((e) => e.id);
  if (ouvertes.has('builder')) espacesParApp.builder = espaces.map((e) => e.id);
  if (ouvertes.has('twenty') && avecCrm.length) espacesParApp.crm = avecCrm;
  const apps = Object.keys(espacesParApp);
  // « Connecter Claude » : l'atelier de l'espace (un par tenant) naît du clic de l'utilisateur, plus de liste à la main.
  const ids = espaces.map((e) => e.id);
  const tenantDemande = un(params.tenant);
  const tenantClaude = tenantDemande && ids.includes(tenantDemande)
    ? tenantDemande
    : ids.length ? ((await premierEspaceOuvert(prisma as never, ids)) ?? ids[0]) : null;
  const abonnementBranche = branchements.some((b) => b.fournisseur === FOURNISSEUR_ABONNEMENT);
  const atelier = tenantClaude ? await etatAtelier(prisma as never, tenantClaude, (id) => adresseAtelierDuTenant(id)) : 'rien';
  const etatClaude: EtatClaude = atelier === 'coupe' ? 'coupe' : atelier === 'ne' ? (abonnementBranche ? 'connecte' : 'a_connecter') : atelier;
  // Le retour vers l'app ne suit que l'origine d'une app déclarée (même règle que `next` du rebond).
  const retour = parseNext(un(params.retour) ?? null, process.env.DEPLOY_ENV)?.url ?? null;
  const appDemandeuse = un(params.connecter) === 'claude' ? (un(params.app)?.match(/^[a-z0-9-]{1,32}$/)?.[0] ?? 'Votre app') : null;
  const cleDepliee = un(params.cle) === '1';
  const cles = branchements.filter((b) => b.fournisseur !== FOURNISSEUR_ABONNEMENT);
  const espacesVus = espaces.map((e) => ({ id: e.id, nom: e.nom }));

  return (
    <div className="max-w-2xl mx-auto p-6 space-y-6">
      <DashboardPageHeader
        title="Assistants IA"
        description="Une seule connexion donne à votre assistant l'accès à toutes vos apps Veridian, en votre nom."
        icon={BotIcon}
      />
      {tenantClaude && (
        <Card className="p-6 space-y-4">
          <h2 className="text-lg font-medium">Connecter Claude</h2>
          <ConnecterClaude tenantId={tenantClaude} etat={etatClaude} demandeePar={appDemandeuse ? NOMS_APPS[appDemandeuse] ?? appDemandeuse : null} retour={retour} />
        </Card>
      )}
      <Card className="p-6 space-y-4">
        <h2 className="text-lg font-medium">Utiliser Veridian ailleurs</h2>
        <OngletsIa
          ongletInitial={ongletDepuisUrl(params.onglet)}
          mcp={<PanneauMcp liens={liensInstallation()} appsPorte={appsPorte} />}
          cli={<PanneauCli />}
          kit={<PanneauKit />}
        />
      </Card>
      <Card className="p-6 space-y-4">
        <h2 className="text-lg font-medium">Assistants connectés</h2>
        <ConnexionsIa connexions={connexions} />
      </Card>
      {/* L'assistant DANS l'app (CRM, Academy) ne passe pas par le connecteur : lui seul peut avoir besoin d'une clé. */}
      {apps.length > 0 && (cles.length > 0 || abonnementBranche) ? (
        <Card className="p-6 space-y-4">
          <h2 className="text-lg font-medium">L&apos;assistant intégré à vos apps</h2>
          <MonIa branchements={cles} espaces={espacesVus} activations={activations} apps={apps} espacesParApp={espacesParApp} />
        </Card>
      ) : espacesParApp.crm || cles.length > 0 ? (
        <details className="rounded-lg border border-border p-4" open={cleDepliee}>
          <summary className="cursor-pointer text-sm text-muted-foreground">Utiliser une clé d&apos;API à la place</summary>
          <div className="space-y-4 pt-4">
            <p className="text-sm text-muted-foreground">
              Facultatif. « Connecter Claude » suffit ; une clé d&apos;API ne sert qu&apos;à qui préfère payer l&apos;usage chez son fournisseur.
            </p>
            <MonIa branchements={cles} espaces={espacesVus} activations={activations} apps={apps} espacesParApp={espacesParApp} />
          </div>
        </details>
      ) : null}
    </div>
  );
}
