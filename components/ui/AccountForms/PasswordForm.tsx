'use client';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { signOut } from 'next-auth/react';
import { useState } from 'react';

import { PASSWORD_RULE_TEXT, passwordPolicyError } from '@/lib/auth/password-policy';
import { MESSAGE_RESEAU } from '@/lib/ui/messages';
import { redirectIfReauthRequired } from '@/lib/auth/reauth-redirect';

/**
 * PasswordForm — Auth.js v5
 *
 * POST vers /api/account/password (route protégée par requireUser()).
 * Le hash est stocké dans `Account.access_token` pour le provider 'credentials'.
 */
export default function PasswordForm({ aUnMotDePasse = true }: { aUnMotDePasse?: boolean }) {
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(false);

    const regle = passwordPolicyError(newPassword);
    if (regle) {
      setError(regle);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Les mots de passe ne correspondent pas');
      return;
    }

    setIsSubmitting(true);

    try {
      const res = await fetch('/api/account/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(aUnMotDePasse ? { oldPassword, newPassword } : { newPassword }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (redirectIfReauthRequired(data)) return;
        setError(data.message || data.error || 'Échec de la mise à jour du mot de passe');
        return;
      }

      // Le changement a coupé toutes les sessions, celle-ci comprise : retour à la connexion.
      await signOut({ callbackUrl: '/login' });
    } catch {
      setError(MESSAGE_RESEAU);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form method="post" onSubmit={handleSubmit} className="space-y-4" noValidate>
      {error && (
        <div role="alert" className="p-4 rounded-md bg-destructive/10 border border-destructive/20">
          <p className="text-sm text-destructive font-medium">{error}</p>
        </div>
      )}

      {success && (
        <div className="p-4 rounded-md bg-green-500/10 border border-green-500/20">
          <p className="text-sm text-green-600 dark:text-green-400 font-medium">
            Mot de passe mis à jour.
          </p>
        </div>
      )}

      {aUnMotDePasse && (
        <div className="space-y-2">
          <Label htmlFor="old-password">Mot de passe actuel</Label>
          <Input
            id="old-password"
            type="password"
            autoComplete="current-password"
            value={oldPassword}
            onChange={(e) => setOldPassword(e.target.value)}
            required
            disabled={isSubmitting}
          />
        </div>
      )}

      <div className="space-y-2">
        <Label htmlFor="new-password">Nouveau mot de passe</Label>
        <Input
          id="new-password"
          type="password"
          placeholder="Saisir le nouveau mot de passe"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          required
          disabled={isSubmitting}
        />
        <p className="text-xs text-muted-foreground">
          {PASSWORD_RULE_TEXT}
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="confirm-password">Confirmer le nouveau mot de passe</Label>
        <Input
          id="confirm-password"
          type="password"
          placeholder="Confirmer le nouveau mot de passe"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          required
          disabled={isSubmitting}
        />
      </div>

      <Button
        type="submit"
        disabled={isSubmitting || !newPassword || !confirmPassword || (aUnMotDePasse && !oldPassword)}
        className="w-full"
      >
        {isSubmitting ? 'Mise à jour...' : 'Mettre à jour le mot de passe'}
      </Button>
    </form>
  );
}
