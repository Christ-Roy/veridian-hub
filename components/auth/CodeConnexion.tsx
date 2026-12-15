'use client';

// Connexion par code reçu par mail (15/12) : une adresse, un code à 6 chiffres (ou le lien du mail), et c'est tout.
import { useRouter, useSearchParams } from 'next/navigation';
import { signIn } from 'next-auth/react';
import { useState } from 'react';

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

export function CodeConnexion({ bounceApp = null }: { bounceApp?: string | null }) {
  const router = useRouter();
  const { destination, complete } = useDestination(bounceApp);
  const [ouvert, setOuvert] = useState(false);
  const [etape, setEtape] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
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

  if (!ouvert) {
    return (
      <div className="mt-4 text-center">
        <button type="button" className="inline-flex min-h-11 items-center justify-center text-sm underline underline-offset-4" onClick={() => setOuvert(true)}>
          Recevoir un code par mail
        </button>
      </div>
    );
  }

  if (etape === 'email') {
    return (
      <form className="mt-4 flex flex-col gap-3" onSubmit={demander}>
        <label htmlFor="code-email" className="text-sm font-medium">Votre adresse</label>
        <Input id="code-email" type="email" autoComplete="email" autoCapitalize="none" placeholder="vous@exemple.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <p className="text-xs text-muted-foreground">Vous recevrez un code à 6 chiffres, valable 10 minutes.</p>
        {erreur && <p className="text-sm text-destructive text-center">{erreur}</p>}
        <Button type="submit" disabled={envoi}>{envoi ? 'Envoi…' : 'Recevoir mon code'}</Button>
      </form>
    );
  }

  return (
    <form className="mt-4 flex flex-col gap-3" onSubmit={confirmer}>
      <p className="text-sm text-center">Si cette adresse est connue, un code vient d’arriver dans sa boîte. Saisissez-le ici, ou ouvrez le lien du mail.</p>
      <label htmlFor="code-chiffres" className="text-sm font-medium">Code à 6 chiffres</label>
      <Input id="code-chiffres" inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} required />
      {erreur && <p className="text-sm text-destructive text-center">{erreur}</p>}
      <Button type="submit" disabled={envoi || code.length !== 6}>{envoi ? 'Connexion…' : 'Me connecter'}</Button>
      <button type="button" className="inline-flex min-h-11 items-center justify-center text-sm underline" onClick={() => { setEtape('email'); setCode(''); setErreur(null); }}>
        Changer d’adresse ou renvoyer un code
      </button>
    </form>
  );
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
