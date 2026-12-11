// Saisie du code affiché par la CLI `veridian login` (VER-282, docs/CONTRAT-CLI.md §7). Même consentement que /oauth/authorize.
import { redirect } from 'next/navigation';

import { auth } from '@/auth';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { VeridianHubLogo } from '@/components/icons/VeridianHubLogo';
import { isEmailProvenForSession } from '@/lib/auth/email-proof';
import { getCurrentUser } from '@/lib/auth/get-user';
import { connecteursOuverts } from '@/lib/connecteurs/registre';
import { normaliserCodeUtilisateur } from '@/lib/mcp/device';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const MESSAGES: Record<string, string> = {
  code_inconnu_ou_expire: 'Ce code est inconnu ou a expiré. Relancez « veridian login » pour en obtenir un nouveau.',
  code_illisible: 'Ce code ne ressemble pas à un code Veridian (8 caractères).',
  deja_traite: 'Ce code a déjà été traité.',
  connexion: 'Connexion au Hub nécessaire.',
  adresse_non_prouvee: 'Confirmez d\'abord votre adresse depuis votre espace Veridian.',
};

function Ecran({ titre, children }: { titre: string; children: React.ReactNode }) {
  return (
    <div className="auth-screen min-h-screen w-full flex items-center justify-center p-6">
      <div className="w-full max-w-md">
        <div className="flex justify-center mb-6">
          <VeridianHubLogo size="md" href="/" />
        </div>
        <Card className="relief-card border p-6 space-y-4">
          <h1 className="text-xl font-semibold">{titre}</h1>
          {children}
        </Card>
      </div>
    </div>
  );
}

export default async function DevicePage({ searchParams }: Props) {
  const brut = await searchParams;
  const texte = (k: string) => (typeof brut[k] === 'string' ? (brut[k] as string) : undefined);
  const codeBrut = texte('user_code');

  const user = await getCurrentUser();
  if (!user) {
    const ici = `/oauth/device${codeBrut ? `?user_code=${encodeURIComponent(codeBrut)}` : ''}`;
    redirect(`/login?callbackUrl=${encodeURIComponent(ici)}`);
  }

  const session = await auth();
  if (session?.user?.impersonated === true || session?.user?.federe === true) {
    return (
      <Ecran titre="Impossible avec cette session">
        <p className="text-sm text-muted-foreground">Une CLI ne se connecte que par le titulaire du compte, depuis sa propre connexion.</p>
      </Ecran>
    );
  }
  if (!(await isEmailProvenForSession(user.id))) {
    return (
      <Ecran titre="Confirmez d'abord votre adresse">
        <p className="text-sm text-muted-foreground">Votre adresse {user.email} n&apos;est pas encore confirmée.</p>
      </Ecran>
    );
  }

  if (texte('fait') === 'autorise') {
    return (
      <Ecran titre="Terminé">
        <p className="text-sm">La CLI est connectée. Vous pouvez fermer cette page.</p>
      </Ecran>
    );
  }
  if (texte('fait') === 'refuse') {
    return (
      <Ecran titre="Connexion refusée">
        <p className="text-sm text-muted-foreground">La CLI n&apos;a reçu aucun accès.</p>
      </Ecran>
    );
  }

  const erreur = texte('erreur');
  const attente = Math.max(1, Math.ceil(Number(texte('attente') ?? 600) / 60));
  const aviso = erreur === 'trop_de_tentatives'
    ? `Trop de tentatives. Patientez environ ${attente} minute${attente > 1 ? 's' : ''}, puis réessayez.`
    : erreur ? MESSAGES[erreur] ?? 'Une erreur est survenue. Relancez la connexion.' : undefined;
  const code = codeBrut ? normaliserCodeUtilisateur(codeBrut) : null;

  if (!code) {
    return (
      <Ecran titre="Connecter la CLI Veridian">
        {aviso ? <p className="text-sm text-destructive">{aviso}</p> : null}
        <p className="text-sm text-muted-foreground">Saisissez le code affiché dans votre terminal.</p>
        <form method="get" action="/oauth/device" className="space-y-3">
          <input name="user_code" autoComplete="off" autoCapitalize="characters" placeholder="XXXX-XXXX" className="w-full border rounded px-3 py-2 font-mono tracking-widest" />
          <Button type="submit" className="w-full">
            Continuer
          </Button>
        </form>
      </Ecran>
    );
  }

  const services = connecteursOuverts(user.supabaseUserId);
  const affiche = `${code.slice(0, 4)}-${code.slice(4)}`;
  return (
    <Ecran titre="Autoriser la CLI Veridian">
      <p className="text-sm">
        Un terminal demande à accéder à votre compte Veridian <strong>{user.email}</strong>, code <strong className="font-mono">{affiche}</strong>.
      </p>
      <ul className="text-sm text-muted-foreground list-disc pl-5 space-y-1">
        <li>La CLI agira en votre nom, avec les outils de vos apps Veridian, jusqu&apos;à déconnexion.</li>
        {services ? <li>Elle pourra aussi utiliser les services extérieurs que vous reliez dans Connexions.</li> : null}
        <li>Vous pourrez couper cet accès depuis Réglages, Sécurité.</li>
      </ul>
      <form method="post" action="/api/oauth/device/decision" className="flex gap-3 pt-2">
        <input type="hidden" name="user_code" value={code} />
        {services ? <input type="hidden" name="services" value="1" /> : null}
        <Button type="submit" name="decision" value="autoriser" className="flex-1">
          Autoriser
        </Button>
        <Button type="submit" name="decision" value="refuser" variant="outline" className="flex-1">
          Refuser
        </Button>
      </form>
    </Ecran>
  );
}
