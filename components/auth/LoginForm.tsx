'use client';

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldDescription,
  FieldSeparator,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import Link from "next/link";
import { useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { signIn } from "next-auth/react";
import { LoginErrorBanner } from "@/components/auth/LoginErrorBanner";
import { OAuthButtons, SignupLink } from "@/components/auth/OAuthButtons";
import { safeCallback } from "@/lib/auth/safe-callback";
import { Mail } from "lucide-react";

export interface LoginFormProps extends React.ComponentProps<"form"> {
  allowEmail?: boolean;
  allowOauth?: boolean;
  /**
   * Nom de l'app cible si on est en mode bounce OAuth depuis une app
   * downstream (`?next=` détecté + validé côté server). Quand non-null,
   * les boutons OAuth redirigent vers `/auth/bounce` après le login pour
   * fabriquer le magic link app cible.
   */
  bounceApp?: string | null;
  /**
   * Bascule vers la connexion par code (16/12, Robert : une seule action principale à la fois).
   * Reçoit l'adresse déjà saisie, pour ne pas la faire retaper.
   */
  onCode?: (email: string) => void;
}

export function LoginForm({
  className,
  allowEmail = true,
  allowOauth = true,
  bounceApp = null,
  onCode,
  ...props
}: LoginFormProps) {
  const emailRef = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedCallbackUrl = searchParams.get('callbackUrl');
  // Si on est en mode bounce, on FORCE le callbackUrl vers /auth/bounce.
  // L'override est volontaire : l'app downstream a délégué l'auth au Hub
  // dans le but de bouncer, on ne laisse pas un `callbackUrl=` arbitraire
  // détourner le flow.
  const callbackUrl = bounceApp
    ? '/api/auth/bounce/complete'
    : safeCallback(requestedCallbackUrl);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Le domaine de l'adresse choisit la méthode (VER-261) : une organisation qui demande son fournisseur y envoie. Il ne prouve rien.
  const [methode, setMethode] = useState<{ vers: string; fournisseur: string } | null>(null);
  const [autrement, setAutrement] = useState(false);
  const vue = useRef('');
  const methodeDe = async (email: string): Promise<{ vers: string; fournisseur: string } | null> => {
    const domaine = email.trim().toLowerCase().split('@')[1] ?? '';
    if (!/\.[a-z]{2,}$/.test(domaine)) return null;
    vue.current = domaine;
    try {
      const r = await fetch('/api/auth/methode', { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ email: email.trim() }) });
      const j = r.ok ? ((await r.json()) as { methode?: string; vers?: string; fournisseur?: string }) : null;
      return j?.methode === 'fournisseur' && j.vers?.startsWith('/connexion/') ? { vers: j.vers, fournisseur: j.fournisseur ?? 'votre organisation' } : null;
    } catch {
      return null;
    }
  };
  const regarder = async (email: string) => {
    const domaine = email.trim().toLowerCase().split('@')[1] ?? '';
    if (autrement || domaine === vue.current) return;
    const m = await methodeDe(email);
    if (vue.current === domaine || m === null) setMethode(m);
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);

    const formData = new FormData(e.currentTarget);
    const email = String(formData.get('email') ?? '');
    const password = String(formData.get('password') ?? '');

    // Son organisation demande son fournisseur : on y part, sauf si elle a choisi « me connecter autrement ».
    if (!autrement) {
      const m = methode ?? (await methodeDe(email));
      if (m) {
        window.location.assign(m.vers);
        return;
      }
    }

    // D10 : Hub coupé, cookie tiers bloqué ou erreur de configuration ne doivent ni laisser le
    // bouton bloqué, ni afficher un faux « mot de passe invalide ».
    try {
      // D3 : d'abord le mot de passe, côté serveur. Un compte à double vérification reçoit le code
      // et part sur /auth/mfa, avec la suite demandée ; il n'obtient aucune session ici.
      const pre = await fetch('/api/auth/mfa/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ email, password }),
      });
      if (pre.status === 401) {
        setError('Email ou mot de passe invalide.');
        setIsSubmitting(false);
        return;
      }
      if (pre.status === 429) {
        setError('Trop d’essais récents. Patientez quelques minutes, ou utilisez « Mot de passe oublié ».');
        setIsSubmitting(false);
        return;
      }
      if (!pre.ok) {
        setError('Connexion impossible pour le moment. Réessayez dans un instant.');
        setIsSubmitting(false);
        return;
      }
      const etape = (await pre.json()) as { mfa?: boolean };
      if (etape.mfa) {
        router.push(`/auth/mfa?next=${encodeURIComponent(callbackUrl)}`);
        return;
      }

      const res = await signIn('credentials', {
        email,
        password,
        redirect: false,
      });

      if (res?.error) {
        setError(
          res.error === 'CredentialsSignin'
            ? 'Email ou mot de passe invalide.'
            : 'Connexion impossible pour le moment. Réessayez dans un instant.',
        );
        setIsSubmitting(false);
        return;
      }

      // Le rebond finit sur une autre origine, et /oidc/* est servi par la tâche hub-oidc (pas une page Next) : une navigation
      // complète, pas le routeur (VER-275 : le retour vers l'autorisation OIDC n'aboutissait pas par router.push).
      if (bounceApp || callbackUrl.startsWith('/oidc/')) {
        window.location.assign(callbackUrl);
        return;
      }
      router.push(callbackUrl);
      router.refresh();
    } catch {
      setError('Connexion impossible pour le moment. Réessayez dans un instant.');
      setIsSubmitting(false);
    }
  };

  return (
    <form method="post" className={cn("flex flex-col gap-6", className)} onSubmit={handleSubmit} {...props}>
      <FieldGroup>
        <div className="flex flex-col items-center gap-1 text-center">
          <h1 className="text-2xl font-bold">Connexion</h1>
          <p className="text-muted-foreground text-sm text-balance">
            {bounceApp
              ? `Connectez-vous pour revenir sur ${bounceApp}`
              : 'Accédez à votre espace Veridian'}
          </p>
        </div>
        <LoginErrorBanner />
        {allowEmail && (
          <>
            <Field>
              <FieldLabel htmlFor="email">Email</FieldLabel>
              <Input
                ref={emailRef}
                id="email"
                name="email"
                type="email"
                placeholder="vous@exemple.com"
                autoCapitalize="none"
                autoComplete="email"
                autoCorrect="off"
                onBlur={(e) => void regarder(e.currentTarget.value)}
                onChange={(e) => { if (methode) { setMethode(null); vue.current = ''; } if (autrement) setAutrement(false); void e; }}
                required
              />
            </Field>
            {methode ? (
              <p role="status" className="text-sm text-muted-foreground text-center">Votre organisation se connecte avec {methode.fournisseur}.</p>
            ) : (
            <Field>
              <div className="flex items-center">
                <FieldLabel htmlFor="password">Mot de passe</FieldLabel>
                <Link
                  href="/signin/forgot_password"
                  className="ml-auto inline-flex min-h-11 items-center text-sm underline-offset-4 hover:underline"
                >
                  Mot de passe oublié ?
                </Link>
              </div>
              <PasswordInput
                id="password"
                name="password"
                autoComplete="current-password"
                required
              />
            </Field>
            )}
            {error && (
              <p className="text-sm text-destructive text-center">{error}</p>
            )}
            <Field>
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? 'Connexion…' : methode ? `Continuer avec ${methode.fournisseur}` : 'Se connecter'}
              </Button>
              {methode ? (
                <button type="button" className="inline-flex min-h-11 items-center justify-center text-sm underline" onClick={() => { setAutrement(true); setMethode(null); }}>
                  Me connecter autrement
                </button>
              ) : null}
            </Field>
          </>
        )}

        {(allowOauth || onCode) && <FieldSeparator>Ou continuer avec</FieldSeparator>}
        {allowOauth && <OAuthButtons callbackUrl={callbackUrl} footer={onCode ? undefined : <SignupLink />} />}
        {onCode && (
          <Field>
            <Button variant="outline" type="button" className="w-full" onClick={() => onCode(emailRef.current?.value.trim() ?? '')}>
              <Mail aria-hidden="true" />
              Recevoir un code par mail
            </Button>
            {allowOauth && <FieldDescription className="text-center"><SignupLink /></FieldDescription>}
          </Field>
        )}
      </FieldGroup>
    </form>
  );
}
