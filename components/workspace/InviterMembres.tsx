'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type Ligne = { email: string; etat: string; detail?: string };

/** Invite des adresses dans l'espace (POST /api/organisations/membres). Une adresse sans compte prouvé est pré-inscrite et rejoint l'espace à sa première connexion. */
export function InviterMembres({ tenantId }: { tenantId: string }) {
  const router = useRouter();
  const [texte, setTexte] = useState('');
  const [enCours, setEnCours] = useState(false);
  const [lignes, setLignes] = useState<Ligne[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const envoyer = async (e: React.FormEvent) => {
    e.preventDefault();
    const membres = texte
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((email) => ({ email }));
    if (membres.length === 0 || enCours) return;
    setEnCours(true);
    setErreur(null);
    try {
      const res = await fetch('/api/organisations/membres', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenant: tenantId, membres }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErreur(typeof data.error === 'string' ? data.error : `HTTP ${res.status}`);
        return;
      }
      setLignes(data.lignes as Ligne[]);
      setTexte('');
      router.refresh();
    } catch {
      setErreur('Erreur réseau. Réessayez.');
    } finally {
      setEnCours(false);
    }
  };

  return (
    <form onSubmit={envoyer} className="space-y-3">
      <div className="space-y-2">
        <Label htmlFor="invitations-adresses">Adresses à inviter</Label>
        <Input id="invitations-adresses" type="text" value={texte} onChange={(e) => setTexte(e.target.value)} placeholder="prenom@exemple.fr, autre@exemple.fr" disabled={enCours} />
      </div>
      <Button type="submit" disabled={enCours || texte.trim() === ''}>
        {enCours ? 'Invitation…' : 'Inviter'}
      </Button>
      {erreur && <p role="alert" className="text-sm text-destructive">Invitation refusée : {erreur}</p>}
      {lignes && (
        <ul className="text-sm space-y-1" aria-label="Résultat de l'invitation">
          {lignes.map((l) => (
            <li key={l.email}>
              {l.email} : {l.etat === 'joint' ? 'ajouté' : l.etat === 'preinscrit' ? 'invité, rejoindra l\'espace à sa première connexion' : l.etat === 'deja' ? 'déjà membre' : `refusé (${l.detail ?? l.etat})`}
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}
