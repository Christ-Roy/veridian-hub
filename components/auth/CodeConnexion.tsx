'use client';

// Connexion par code reçu par mail (15/12) : une adresse, un code à 6 chiffres (ou le lien du mail), et c'est tout.
import { useRouter, useSearchParams } from 'next/navigation';
import { signIn } from 'next-auth/react';
import { useState } from 'react';

import { LoginForm } from '@/components/auth/LoginForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { safeCallback } from '@/lib/auth/safe-callback';

const MESSAGES: Record<string, string> = {
  rate_limited: 'Trop d’essais récents. Patientez quelques minutes.',
  mfa_requise: 'Ce compte demande une double vérification : connectez-vous avec votre mot de passe.',
  adresse_secondaire: 'Cette adresse est une adresse secondaire : connectez-vous avec votre adresse principale.',
};
const messageDe = (erreur: string | undefined): string => (erreur && MESSAGES[erreur]) || 'Code invalide ou expiré. Demandez-en un nouveau.';

/** Où va la personne une fois connectée : même règle que le formulaire de mot de passe. */
export function useDestination(bounceApp: string | null | undefined): { destination: string; complete: boolean } {
  const params = useSearchParams();
  const destination = bounceApp ? '/api/auth/bounce/complete' : safeCallback(params.get('callbackUrl'));
  return { destination, complete: Boolean(bounceApp) || destination.startsWith('/oidc/') };
}

export function allerA(router: ReturnType<typeof useRouter>, destination: string, complete: boolean): void {
  if (complete) {
    window.location.assign(destination);
    return;
  }
  router.push(destination);
  router.refresh();
}

/**
 * La connexion par code REMPLACE le formulaire de mot de passe dans la carte (16/12, Robert : « C'est horrible »,
 * deux formulaires empilés, deux boutons principaux). Une étape à la fois, un seul bouton principal, un retour au mot de passe.
 */
export function CodeConnexion({ bounceApp = null, emailInitial = '', onRetour }: { bounceApp?: string | null; emailInitial?: string; onRetour?: () => void }) {
  const router = useRouter();
  const { destination, complete } = useDestination(bounceApp);
  const [etape, setEtape] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState(emailInitial);
  const [code, setCode] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const demander = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErreur(null);
    setEnvoi(true);
    try {
      const r = await fetch('/api/auth/code/demander', { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ email: email.trim() }) });
      const j = (await r.json().catch(() => null)) as { methode?: string; vers?: string } | null;
      if (r.status === 429) setErreur('Trop de demandes. Patientez avant d’en refaire une.');
      else if (!r.ok) setErreur('Envoi impossible pour le moment. Réessayez dans un instant.');
      else if (j?.methode === 'fournisseur' && j.vers) window.location.assign(j.vers);
      else setEtape('code');
    } catch {
      setErreur('Envoi impossible pour le moment. Réessayez dans un instant.');
    } finally {
      setEnvoi(false);
    }
  };

  const confirmer = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErreur(null);
    setEnvoi(true);
    try {
      const res = await signIn('code', { email: email.trim(), code: code.trim(), redirect: false });
      if (res?.error) {
        setErreur(messageDe(res.error));
        setEnvoi(false);
        return;
      }
      allerA(router, destination, complete);
    } catch {
      setErreur('Connexion impossible pour le moment. Réessayez dans un instant.');
      setEnvoi(false);
    }
  };

  const entete = (
    <div className="flex flex-col items-center gap-1 text-center">
      <h1 className="text-2xl font-bold">Connexion par code</h1>
      <p className="text-muted-foreground text-sm text-balance">
        {etape === 'email'
          ? 'Recevez un code à 6 chiffres, valable 10 minutes.'
          : <>Si cette adresse est connue, un code vient d’y arriver :<strong className="block font-medium text-foreground [overflow-wrap:anywhere]">{email.trim()}</strong>Saisissez-le, ou ouvrez le lien du mail.</>}
      </p>
    </div>
  );
  const retour = onRetour ? (
    <button type="button" className="inline-flex min-h-11 items-center justify-center text-sm underline underline-offset-4" onClick={onRetour}>
      Revenir au mot de passe
    </button>
  ) : null;

  if (etape === 'email') {
    return (
      <form className="flex flex-col gap-6" onSubmit={demander}>
        {entete}
        <div className="flex flex-col gap-3">
          <label htmlFor="code-email" className="text-sm font-medium">Email</label>
          <Input id="code-email" type="email" autoComplete="email" autoCapitalize="none" autoFocus placeholder="vous@exemple.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        {erreur && <p className="text-sm text-destructive text-center">{erreur}</p>}
        <div className="flex flex-col gap-1">
          <Button type="submit" disabled={envoi}>{envoi ? 'Envoi…' : 'Recevoir mon code'}</Button>
          {retour}
        </div>
      </form>
    );
  }

  return (
    <form className="flex flex-col gap-6" onSubmit={confirmer}>
      {entete}
      <div className="flex flex-col gap-3">
        <label htmlFor="code-chiffres" className="text-sm font-medium">Code à 6 chiffres</label>
        <Input id="code-chiffres" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={6} pattern="[0-9]{6}" className="text-center text-lg tracking-[0.5em]" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} required />
      </div>
      {erreur && <p className="text-sm text-destructive text-center">{erreur}</p>}
      <div className="flex flex-col gap-1">
        <Button type="submit" disabled={envoi || code.length !== 6}>{envoi ? 'Connexion…' : 'Me connecter'}</Button>
        <button type="button" className="inline-flex min-h-11 items-center justify-center text-sm underline underline-offset-4" onClick={() => { setEtape('email'); setCode(''); setErreur(null); }}>
          Changer d’adresse ou renvoyer un code
        </button>
        {retour}
      </div>
    </form>
  );
}

/** La carte de connexion : le mot de passe (et ses alternatives) OU le code par mail, jamais les deux. `?methode=code` ouvre le code d'emblée (lien d'une procédure). */
export function CarteConnexion({ allowEmail, allowOauth, bounceApp = null }: { allowEmail: boolean; allowOauth: boolean; bounceApp?: string | null }) {
  const params = useSearchParams();
  const [code, setCode] = useState<{ email: string } | null>(allowEmail && params.get('methode') === 'code' ? { email: '' } : null);
  if (code && allowEmail) return <CodeConnexion bounceApp={bounceApp} emailInitial={code.email} onRetour={() => setCode(null)} />;
  return <LoginForm allowEmail={allowEmail} allowOauth={allowOauth} bounceApp={bounceApp} onCode={allowEmail ? (email) => setCode({ email }) : undefined} />;
}

/** Le lien du mail : le code est dans l'adresse, il ne se consomme qu'au clic (un scanner de mail qui suit le lien ne connecte personne). */
export function CodeLien({ email, code }: { email: string; code: string }) {
  const router = useRouter();
  const { destination, complete } = useDestination(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  const connecter = async () => {
    setErreur(null);
    setEnvoi(true);
    try {
      const res = await signIn('code', { email, code, redirect: false });
      if (res?.error) {
        setErreur(messageDe(res.error));
        setEnvoi(false);
        return;
      }
      allerA(router, destination, complete);
    } catch {
      setErreur('Connexion impossible pour le moment. Réessayez dans un instant.');
      setEnvoi(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">Connexion à Veridian pour <strong>{email}</strong>.</p>
      {erreur && <p className="text-sm text-destructive">{erreur}</p>}
      <Button type="button" onClick={connecter} disabled={envoi}>{envoi ? 'Connexion…' : 'Me connecter'}</Button>
    </div>
  );
}
