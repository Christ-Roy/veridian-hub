'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/**
 * Renommage de l'espace : le nom affiché de l'organisation (PATCH /api/organisations/nom, seul propriétaire).
 * Remplace l'ancien renommage du workspace (retiré, 16/12).
 */
export function NomOrganisationForm({ tenantId, currentName, canRename }: { tenantId: string; currentName: string; canRename: boolean }) {
  const router = useRouter();
  const [name, setName] = useState(currentName);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || trimmed === currentName || isSubmitting) return;

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/organisations/nom', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenant: tenantId, nom_affiche: trimmed }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        toast.error('Renommage échoué', { description: mapErrorCode(data.error) ?? `HTTP ${res.status}`, duration: 5000 });
        return;
      }

      toast.success('Espace renommé.', { description: `Nouveau nom : ${data.nom}` });
      router.refresh();
    } catch (err) {
      toast.error('Erreur réseau', { description: err instanceof Error ? err.message : 'Réessaie.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const disabled = !canRename || isSubmitting || !name.trim() || name.trim() === currentName;

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <div className="space-y-2">
        <Label htmlFor="nom-espace">Nom de l&apos;espace</Label>
        <Input
          id="nom-espace"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={80}
          disabled={!canRename || isSubmitting}
          aria-describedby="nom-espace-aide"
        />
        <p id="nom-espace-aide" className="text-xs text-muted-foreground">
          80 caractères maximum.{' '}
          {!canRename && <span className="text-destructive">Seul le propriétaire peut renommer cet espace.</span>}
        </p>
      </div>
      <Button type="submit" disabled={disabled}>
        {isSubmitting ? 'Mise à jour…' : 'Renommer'}
      </Button>
    </form>
  );
}

function mapErrorCode(code: unknown): string | null {
  if (typeof code !== 'string') return null;
  switch (code) {
    case 'forbidden_not_owner':
      return 'Seul le propriétaire peut renommer cet espace.';
    case 'invalid_payload':
      return 'Nom invalide (1 à 80 caractères).';
    default:
      return null;
  }
}
