import { LoginForm } from '@/components/auth/LoginForm';
import { CodeConnexion } from '@/components/auth/CodeConnexion';
import { GoogleOneTap } from '@/components/auth/GoogleOneTap';
import { VeridianHubLogo } from '@/components/icons/VeridianHubLogo';
import { AppTree } from '@/components/auth/AppTree';
import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { PorteOrganisation } from '@/components/auth/PorteOrganisation';
import { idpPret } from '@/lib/federation/idp';
import { nomFournisseur } from '@/lib/federation/liaison';
import { COOKIE_PAUSE, COOKIE_PORTE, porteValable } from '@/lib/federation/porte';
import { prisma } from '@/lib/prisma';
import { getAuthTypes } from '@/utils/auth-helpers/settings';
import { Card } from '@/components/ui/card';
import { getCurrentUser } from '@/lib/auth/get-user';
import {
  parseNext,
  verifyNextCookie,
  NEXT_COOKIE_NAME_SECURE,
  NEXT_COOKIE_NAME_INSECURE,
} from '@/lib/auth/bounce-next';
import { issueMagicLinkForApp, BounceError } from '@/lib/auth/bounce-apps';

interface LoginPageProps {
  searchParams: Promise<{
    next?: string;
    mode?: string;
    app?: string;
    reauth?: string;
    normal?: string;
  }>;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const { next: nextRaw, mode, app: appQuery, reauth, normal } = await searchParams;
  const deployEnv = process.env.DEPLOY_ENV;

  // 1. Cas "appel direct depuis une app downstream" : `?next=...` sans mode bounce
  //    encore posé. On délègue à /api/auth/bounce/prepare qui pose le cookie
  //    signé et redirige ici en `?mode=bounce&app=<app>`.
  if (nextRaw && mode !== 'bounce') {
    return redirect(`/api/auth/bounce/prepare?next=${encodeURIComponent(nextRaw)}`);
  }

  // 2. Détermine si on est en mode bounce (cookie signé doit exister).
  let bounceApp: string | null = null;
  let bounceOrigin: string | null = null;
  if (mode === 'bounce') {
    const secret = process.env.AUTH_SECRET;
    const cookieStore = await cookies();
    const cookieValue =
      cookieStore.get(NEXT_COOKIE_NAME_SECURE)?.value ??
      cookieStore.get(NEXT_COOKIE_NAME_INSECURE)?.value ??
      null;
    if (secret && cookieValue) {
      const next = verifyNextCookie(cookieValue, secret);
      if (next) {
        const parsed = parseNext(next, deployEnv);
        if (parsed) {
          bounceApp = parsed.app;
          bounceOrigin = new URL(parsed.url).origin;
        }
      }
    }
    // Si le cookie est expiré / absent / invalide en mode bounce, on
    // ignore silencieusement et on rend le login normal (le user retombera
    // sur /dashboard après login, pas de bounce — mais pas de crash non plus).
  }

  // 3. Auth.js v5 : si déjà loggué…
  const user = await getCurrentUser();
  if (user) {
    // Cas A — user loggué + mode bounce + cookie valide : court-circuiter
    // l'OAuth complet (§6bis.8.4 "user déjà loggué"). On délègue à la page
    // /auth/bounce qui contient déjà la logique downstream.
    if (bounceApp) {
      return redirect('/api/auth/bounce/complete');
    }
    // Cas B — user loggué pas de bounce : flow normal, sauf preuve récente demandée.
    if (!reauth) return redirect('/dashboard');
  }

  const porte = await porteRetenue(Boolean(reauth) || Boolean(normal));
  const { allowOauth, allowEmail } = getAuthTypes();
  // Garde-fou copy : si on est en mode `?mode=bounce&app=X` mais sans cookie
  // valide (cookie expiré), on n'affiche pas le copy "revenir sur X" mensonger.
  // En revanche on garde la valeur de `appQuery` pour info de debug (jamais
  // injectée dans le DOM sans sanitization).
  const safeAppHint = bounceApp ?? (mode === 'bounce' && appQuery ? sanitizeAppName(appQuery) : null);

  return (
    <div className="auth-screen min-h-screen w-full flex flex-col lg:flex-row">
      {/* Google One Tap : popup auto-login en complément du bouton OAuth
          classique. Aucun markup rendu, se gate lui-même.
          NB : on désactive One Tap en mode bounce — l'utilisateur a
          EXPLICITEMENT cliqué sur "Continuer avec Google" depuis l'app
          downstream, on ne veut pas court-circuiter avec un autre compte
          via One Tap. */}
      {!bounceApp && !porte?.auto && <GoogleOneTap callbackUrl="/dashboard" />}

      {/* Left side - Form */}
      <div className="flex-1 flex items-center justify-center p-6 lg:p-12">
        <div className="w-full max-w-sm">
          {/* Logo en haut sur mobile, caché sur desktop */}
          <div className="flex justify-center lg:hidden mb-6">
            <VeridianHubLogo size="md" href="/" />
          </div>

          {/* Formulaire dans une Card avec effet relief (glass + voile dégradé) */}
          <Card className="relief-card border p-6">
            {porte ? <PorteOrganisation {...porte} /> : null}
            <LoginForm
              allowEmail={allowEmail}
              allowOauth={allowOauth}
              bounceApp={safeAppHint}
            />
            {allowEmail && <CodeConnexion bounceApp={safeAppHint} />}
          </Card>
          {/* Un compte local non relié n'a pas sa place ici : le retour lui rend l'écran de son outil,
              qui n'ouvre pas un second rebond automatique (§6bis.8.0, point 3). */}
          {bounceOrigin && (
            <p className="mt-4 text-center text-sm text-muted-foreground">
              <a href={bounceOrigin} className="inline-block py-3 underline hover:text-foreground">
                Revenir à la connexion de l&apos;outil
              </a>
            </p>
          )}
        </div>
      </div>

      {/* Right side - Brand - 50% sur lg screens */}
      <div className="relief-card hidden lg:flex lg:w-1/2 bg-card backdrop-blur-md border-l border-border items-center justify-center p-12">
        <div className="flex flex-col items-center justify-center text-center space-y-8">
          <VeridianHubLogo size="lg" />
          <p className="text-lg text-muted-foreground max-w-md">
            Accédez aux outils Veridian gratuitement pour mettre en place de
            véritables leviers de croissance.
          </p>
          <AppTree className="mt-2" />
        </div>
      </div>
    </div>
  );
}

/** L'organisation que ce navigateur connaît, si sa porte est toujours ouverte. Jamais de départ seul après un essai, une déconnexion ou une demande de preuve. */
async function porteRetenue(attendre: boolean): Promise<{ porte: string; organisation: string; fournisseur: string; auto: boolean } | null> {
  const c = await cookies();
  const porte = porteValable(c.get(COOKIE_PORTE)?.value);
  if (!porte) return null;
  try {
    const i = await idpPret(prisma, { slug: porte });
    if (!i) return null;
    const [o, t] = await Promise.all([prisma.organisation.findUnique({ where: { tenantId: i.tenantId }, select: { nomAffiche: true } }), prisma.tenant.findFirst({ where: { id: i.tenantId }, select: { name: true } })]);
    return { porte, organisation: o?.nomAffiche ?? t?.name ?? 'Votre organisation', fournisseur: nomFournisseur(i.issuer), auto: !attendre && !c.has(COOKIE_PAUSE) };
  } catch {
    return null;
  }
}

/**
 * Sanitization du nom d'app pour affichage UI : caractères safe seulement,
 * longueur bornée. Évite tout XSS si un attaquant arrive à injecter un
 * `?app=` arbitraire dans l'URL (impossible normalement car notre route
 * `prepare` valide via regex avant de poser ce param, mais défense en
 * profondeur).
 */
function sanitizeAppName(raw: string): string | null {
  const clean = raw.replace(/[^a-z0-9-]/gi, '').slice(0, 32).toLowerCase();
  return clean || null;
}
