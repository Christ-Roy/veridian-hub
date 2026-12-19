'use client';

// Confirmer la MFA dans la session en cours, sans se déconnecter (VER-298, 3.3.1) : code par mail, puis saisie.
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { MESSAGE_RESEAU } from '@/lib/ui/messages';

type Props = {
  /** Où aller une fois la preuve faite (ex. l'administration), sinon on reste ici. */
  suite: string | null;
  /** Affiché quand une administration a renvoyé ici : la MFA doit être prouvée pour y entrer. */
  requis: boolean;
};

export function MfaPreuve({ suite, requis }: Props) {
  const [envoye, setEnvoye] = useState(false);
  const [code, setCode] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function envoyer() {
    setPending(true);
    setMessage(null);
    try {
      const res = await fetch('/api/auth/mfa/prouver/envoyer', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(data?.message ?? 'Impossible d’envoyer le code. Réessayez.');
        return;
      }
      setEnvoye(true);
    } catch {
      setMessage(MESSAGE_RESEAU);
    } finally {
      setPending(false);
    }
  }

  async function valider() {
    setPending(true);
    setMessage(null);
    try {
      const res = await fetch('/api/auth/mfa/prouver/valider', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setMessage(data?.error === 'invalid_code' ? 'Code incorrect ou expiré.' : 'Confirmation impossible. Réessayez.');
        return;
      }
      if (suite) window.location.assign(suite);
      else setMessage('Connexion confirmée par le code.');
    } catch {
      setMessage(MESSAGE_RESEAU);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-3">
      <h3 className="text-base font-medium">Confirmer ma connexion par code</h3>
      {requis && (
        <p className="text-sm text-muted-foreground">
          Un compte administrateur entre ici seulement après la validation par code. Recevez un code par mail et saisissez-le.
        </p>
      )}
      {!envoye ? (
        <Button type="button" onClick={envoyer} disabled={pending}>
          Recevoir un code par mail
        </Button>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            aria-label="Code à 6 chiffres"
            className="w-40"
          />
          <Button type="button" onClick={valider} disabled={pending || code.length !== 6}>
            Confirmer
          </Button>
        </div>
      )}
      {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
    </div>
  );
}
