'use client';

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';

/** Bouton « Copier » : copie le texte exact (adresse, commande, bloc de configuration) dans le presse-papiers. */
export function Copier({ texte, libelle }: { texte: string; libelle: string }) {
  const [fait, setFait] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-label={`${libelle} : copier dans le presse-papiers`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(texte);
          setFait(true);
          toast.success(`${libelle} copié`);
          setTimeout(() => setFait(false), 2000);
        } catch {
          toast.error('Copie impossible : sélectionnez le texte à la main');
        }
      }}
    >
      {fait ? <Check className="size-4" /> : <Copy className="size-4" />}
      {libelle}
    </Button>
  );
}
