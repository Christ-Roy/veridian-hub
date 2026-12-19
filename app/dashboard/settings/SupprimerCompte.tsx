'use client';

import { useState } from 'react';
import { signOut } from 'next-auth/react';

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { redirectIfReauthRequired } from '@/lib/auth/reauth-redirect';
import { MESSAGE_RESEAU } from '@/lib/ui/messages';

/**
 * « Supprimer mon compte » (VER-291) : supprime le compte, ses organisations, et révoque chaque accès donné (Google, Microsoft, Gmail, services
 * reliés). POST /api/account/supprimer. L'adresse retapée confirme ; une connexion de plus de 24 h renvoie se reconnecter.
 */
export function SupprimerCompte({ email }: { email: string }) {
  const [ouvert, setOuvert] = useState(false);
  const [saisie, setSaisie] = useState('');
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const confirme = saisie.trim().toLowerCase() === email.toLowerCase();

  async function supprimer() {
    setEnCours(true);
    setErreur(null);
    const res = await fetch('/api/account/supprimer', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ confirmation: saisie }),
    }).catch(() => null);
    if (!res) {
      setErreur(MESSAGE_RESEAU);
      setEnCours(false);
      return;
    }
    if (res.ok) {
      await signOut({ callbackUrl: '/?compte=supprime' });
      return;
    }
    const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string; login_url?: string; organisations?: string[] };
    if (redirectIfReauthRequired(data)) return;
    setErreur(
      data.error === 'abonnement_actif'
        ? 'Votre abonnement est encore en cours : résiliez-le d’abord depuis la page Facturation, puis revenez ici.'
        : data.error === 'organisation_partagee'
          ? `D’autres personnes utilisent ${data.organisations?.length === 1 ? 'votre organisation' : 'vos organisations'} (${(data.organisations ?? []).join(', ')}) : retirez-les ou transmettez la propriété, ou écrivez-nous à contact@veridian.site.`
          : (data.message ?? 'La suppression a échoué. Réessayez, ou écrivez-nous à contact@veridian.site.'),
    );
    setEnCours(false);
  }

  return (
    <AlertDialog open={ouvert} onOpenChange={(o) => { setOuvert(o); if (!o) { setSaisie(''); setErreur(null); } }}>
      <AlertDialogTrigger asChild>
        <Button variant="destructive">Supprimer mon compte</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Supprimer votre compte ?</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2 text-sm">
              <p>
                Votre compte, vos organisations et leurs données dans les applications Veridian sont supprimés. Chaque accès que vous avez
                donné (Google, Microsoft, Gmail, services reliés) est révoqué. C’est définitif.
              </p>
              <p>Pour confirmer, tapez votre adresse : <strong>{email}</strong></p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-2">
          <Label htmlFor="confirmation-suppression">Votre adresse email</Label>
          <Input id="confirmation-suppression" type="email" autoComplete="off" value={saisie} onChange={(e) => setSaisie(e.target.value)} disabled={enCours} />
          {erreur && <p role="alert" className="text-sm text-destructive">{erreur}</p>}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={enCours}>Annuler</AlertDialogCancel>
          <Button variant="destructive" onClick={supprimer} disabled={!confirme || enCours}>
            {enCours ? 'Suppression…' : 'Supprimer définitivement'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
