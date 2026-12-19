'use client';

// Liste et gestes du coffre : ajouter, faire tourner, supprimer. La valeur part au serveur et n'est jamais réaffichée.
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export type SecretVue = {
  id: string;
  nom: string;
  genre: string;
  app: string | null;
  fin: string;
  creeLe: string;
  tourneLe: string | null;
  dernierUsage: string | null;
  auteur: string;
};

const GENRES: Record<string, string> = {
  'cle-ia': 'Clé d\'IA',
  'jeton-fournisseur': 'Jeton d\'un fournisseur',
  'cle-api-app': 'Clé d\'API d\'une app',
  autre: 'Autre secret',
};

const AVIS: Record<string, string> = {
  nom_pris: 'Un secret porte déjà ce nom. Choisissez-en un autre.',
  nom_invalide: 'Nom refusé : 2 à 80 caractères, lettres, chiffres, espaces, points, tirets.',
  genre_invalide: 'Type de secret inconnu.',
  app_invalide: 'Application inconnue.',
  valeur_invalide: 'Valeur refusée : 8 caractères au moins, sans espace.',
  valeur_identique: 'C\'est déjà la valeur enregistrée : rien n\'a changé.',
  role_insuffisant: 'Seul le propriétaire ou un administrateur peut changer le coffre.',
  introuvable: 'Ce secret n\'existe plus.',
  coffre_indisponible: 'Le coffre n\'est pas disponible pour l\'instant. Réessayez plus tard.',
  erreur_interne: 'Une erreur est survenue. Rien n\'a été changé, réessayez.',
};

const date = (s: string | null) => (s ? new Date(s).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : null);

export function Coffre({ tenantId, role, secrets }: { tenantId: string; role: string; secrets: SecretVue[] }) {
  const router = useRouter();
  const peutEcrire = role === 'owner' || role === 'admin';
  const [avis, setAvis] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const [nom, setNom] = useState('');
  const [genre, setGenre] = useState('jeton-fournisseur');
  const [app, setApp] = useState('');
  const [valeur, setValeur] = useState('');
  const [tourne, setTourne] = useState<string | null>(null);
  const [nouvelle, setNouvelle] = useState('');
  const [confirmeSuppr, setConfirmeSuppr] = useState<string | null>(null);

  async function envoyer(url: string, init: RequestInit): Promise<boolean> {
    setOccupe(true);
    setAvis(null);
    try {
      const r = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json' } });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) {
        setAvis(AVIS[j.error ?? ''] ?? AVIS.erreur_interne);
        return false;
      }
      router.refresh();
      return true;
    } catch {
      setAvis(AVIS.erreur_interne);
      return false;
    } finally {
      setOccupe(false);
    }
  }

  async function ajouter(e: React.FormEvent) {
    e.preventDefault();
    const ok = await envoyer('/api/coffre', { method: 'POST', body: JSON.stringify({ tenant: tenantId, nom, genre, app: app || null, valeur }) });
    if (ok) {
      setNom('');
      setValeur('');
      setApp('');
      setAvis('Enregistré. La valeur est chiffrée et ne sera plus affichée.');
    }
  }

  async function faireTourner(e: React.FormEvent, id: string) {
    e.preventDefault();
    const ok = await envoyer(`/api/coffre/${id}`, { method: 'PUT', body: JSON.stringify({ tenant: tenantId, valeur: nouvelle }) });
    if (ok) {
      setTourne(null);
      setNouvelle('');
      setAvis('Valeur remplacée. L\'ancienne n\'est plus utilisable par vos apps.');
    }
  }

  async function supprimer(id: string) {
    const ok = await envoyer(`/api/coffre/${id}?tenant=${tenantId}`, { method: 'DELETE' });
    if (ok) setAvis('Supprimé.');
    setConfirmeSuppr(null);
  }

  return (
    <div className="space-y-6">
      {avis ? <p role="status" className="text-sm">{avis}</p> : null}

      <Card className="p-6">
        {secrets.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucun secret pour l&apos;instant.</p>
        ) : (
          <ul className="divide-y divide-border">
            {secrets.map((s) => (
              <li key={s.id} className="space-y-2 py-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-medium">{s.nom}</p>
                  <p className="text-sm text-muted-foreground">{GENRES[s.genre] ?? s.genre}{s.app ? ` · ${s.app}` : ''}</p>
                </div>
                <p className="text-sm text-muted-foreground">
                  Se termine par <span className="font-mono">…{s.fin}</span>
                  {s.dernierUsage ? ` · utilisé le ${date(s.dernierUsage)}` : ' · jamais utilisé'}
                  {s.tourneLe ? ` · remplacé le ${date(s.tourneLe)}` : ''}
                </p>
                {peutEcrire ? (
                  tourne === s.id ? (
                    <form method="post" className="flex flex-wrap items-end gap-2" onSubmit={(e) => faireTourner(e, s.id)}>
                      <div className="grow">
                        <Label htmlFor={`nouvelle-${s.id}`}>Nouvelle valeur</Label>
                        <Input id={`nouvelle-${s.id}`} type="password" autoComplete="off" value={nouvelle} onChange={(e) => setNouvelle(e.target.value)} />
                      </div>
                      <Button type="submit" disabled={occupe || nouvelle.length < 8}>Remplacer</Button>
                      <Button type="button" variant="ghost" onClick={() => setTourne(null)}>Annuler</Button>
                    </form>
                  ) : confirmeSuppr === s.id ? (
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span>Supprimer « {s.nom} » ? Les apps qui s&apos;en servent ne pourront plus le lire.</span>
                      <Button type="button" variant="destructive" disabled={occupe} onClick={() => supprimer(s.id)}>Confirmer la suppression</Button>
                      <Button type="button" variant="ghost" onClick={() => setConfirmeSuppr(null)}>Non</Button>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <Button type="button" variant="outline" size="sm" onClick={() => { setTourne(s.id); setNouvelle(''); }}>Faire tourner</Button>
                      <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmeSuppr(s.id)}>Supprimer</Button>
                    </div>
                  )
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {peutEcrire ? (
        <Card className="p-6">
          <form method="post" className="space-y-4" onSubmit={ajouter}>
            <h2 className="font-medium">Ajouter un secret</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="coffre-nom">Nom</Label>
                <Input id="coffre-nom" value={nom} onChange={(e) => setNom(e.target.value)} placeholder="Ex. Mistral du service client" required />
              </div>
              <div className="space-y-1">
                <Label htmlFor="coffre-genre">Type</Label>
                <select id="coffre-genre" className="h-9 w-full rounded-md border bg-background px-3 text-sm" value={genre} onChange={(e) => setGenre(e.target.value)}>
                  {Object.entries(GENRES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="coffre-app">Application (facultatif)</Label>
                <Input id="coffre-app" value={app} onChange={(e) => setApp(e.target.value)} placeholder="Ex. crm" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="coffre-valeur">Valeur</Label>
                <Input id="coffre-valeur" type="password" autoComplete="off" value={valeur} onChange={(e) => setValeur(e.target.value)} required />
              </div>
            </div>
            <Button type="submit" disabled={occupe || !nom || valeur.length < 8}>Enregistrer</Button>
          </form>
        </Card>
      ) : (
        <p className="text-sm text-muted-foreground">Vous voyez les secrets de votre organisation. Seul le propriétaire ou un administrateur peut les changer.</p>
      )}
    </div>
  );
}
