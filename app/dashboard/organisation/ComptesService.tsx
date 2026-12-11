'use client';

// Comptes de service de l'organisation (VER-283, docs/CONTRAT-CLI.md §6.1) : une application ou un script qui parle aux apps
// de l'organisation, avec des droits déclarés app par app. Le secret s'affiche UNE fois, avec Copier.
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type Compte = { id: string; nom: string; client_id: string; scopes: string[]; revoque_le: string | null; dernier_usage: string | null };

const APPS: { cle: string; nom: string }[] = [
  { cle: 'notifuse', nom: 'Mail' },
  { cle: 'crm', nom: 'CRM' },
  { cle: 'prospection', nom: 'Prospection' },
  { cle: 'analytics', nom: 'Analytics' },
  { cle: 'academy', nom: 'Academy' },
  { cle: 'builder', nom: 'Builder' },
];

const ERREURS: Record<string, string> = {
  portees_invalides: 'Choisissez au moins une app et un droit.',
  invalid_scope: 'Une des applications choisies n\'est pas disponible. Essayez une autre sélection.',
  proprietaire_ou_admin_seul: 'Seul le propriétaire ou un administrateur peut gérer ces comptes.',
  trop_de_gestes: 'Trop de gestes en peu de temps. Réessayez plus tard.',
  adresse_non_prouvee: 'Confirmez d\'abord votre adresse depuis votre espace Veridian.',
};

export function ComptesService({ tenant }: { tenant: string }) {
  const [comptes, setComptes] = useState<Compte[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [nom, setNom] = useState('');
  const [choix, setChoix] = useState<Record<string, { lecture: boolean; ecriture: boolean }>>({});
  const [nouveau, setNouveau] = useState<{ nom: string; client_id: string; client_secret: string } | null>(null);
  const [copie, setCopie] = useState(false);

  async function charger() {
    try {
      const r = await fetch(`/api/organisations/comptes-service?tenant=${encodeURIComponent(tenant)}`, { headers: { accept: 'application/json' } });
      if (!r.ok) {
        const j = (await r.json().catch(() => ({}))) as { error?: string };
        setErreur(ERREURS[j.error ?? ''] ?? 'Liste indisponible.');
        return;
      }
      const j = (await r.json()) as { comptes: Compte[] };
      setComptes(j.comptes);
    } catch {
      setErreur('Liste indisponible : réessayez.');
    }
  }

  useEffect(() => {
    void charger();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- à la seule ouverture de l'écran de cette organisation
  }, [tenant]);

  function basculer(cle: string, droit: 'lecture' | 'ecriture') {
    setChoix((c) => {
      const actuel = c[cle] ?? { lecture: false, ecriture: false };
      return { ...c, [cle]: { ...actuel, [droit]: !actuel[droit] } };
    });
  }

  async function creer(e: React.FormEvent) {
    e.preventDefault();
    setErreur(null);
    setNouveau(null);
    const scopes = APPS.flatMap((a) => {
      const c = choix[a.cle];
      if (!c) return [];
      return [...(c.lecture ? [`apps:lecture:${a.cle}`] : []), ...(c.ecriture ? [`apps:ecriture:${a.cle}`] : [])];
    });
    if (!nom.trim()) return setErreur('Donnez un nom à ce compte, par exemple « Synchro des contacts ».');
    if (scopes.length === 0) return setErreur('Choisissez au moins une app et un droit.');
    const r = await fetch('/api/organisations/comptes-service', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ tenant_id: tenant, nom: nom.trim(), scopes }),
    });
    const j = (await r.json().catch(() => ({}))) as { error?: string; client_id?: string; client_secret?: string; nom?: string };
    if (!r.ok || !j.client_secret) return setErreur(ERREURS[j.error ?? ''] ?? 'Création impossible. Réessayez.');
    setNouveau({ nom: j.nom ?? nom, client_id: j.client_id ?? '', client_secret: j.client_secret });
    setNom('');
    setChoix({});
    setCopie(false);
    void charger();
  }

  async function copier(texte: string) {
    try {
      await navigator.clipboard.writeText(texte);
      setCopie(true);
    } catch {
      setErreur('Copie impossible : sélectionnez le secret et copiez-le à la main.');
    }
  }

  async function revoquer(c: Compte) {
    if (!window.confirm(`Révoquer le compte « ${c.nom} » ? Ses accès cessent immédiatement, et ce geste ne se défait pas.`)) return;
    const r = await fetch(`/api/organisations/comptes-service/${encodeURIComponent(c.id)}?tenant=${encodeURIComponent(tenant)}`, { method: 'DELETE', headers: { accept: 'application/json' } });
    if (!r.ok) return setErreur('Révocation impossible. Réessayez.');
    void charger();
  }

  const actifs = (comptes ?? []).filter((c) => !c.revoque_le);

  return (
    <section className="mt-6 flex flex-col gap-4 rounded-lg border border-border p-4" aria-label="Comptes de service">
      <div>
        <p className="font-medium">Comptes de service</p>
        <p className="text-sm text-muted-foreground">
          Pour un outil ou un script qui doit agir dans les apps de l&apos;organisation, sans passer par une personne. Il ne voit que cette organisation.
        </p>
      </div>

      {erreur ? <p role="alert" className="text-sm text-destructive">{erreur}</p> : null}

      {nouveau ? (
        <div role="status" className="flex flex-col gap-2 rounded-md border border-amber-500 bg-amber-50 p-3 text-sm dark:bg-amber-950">
          <p className="font-medium">Compte « {nouveau.nom} » créé. Copiez le secret maintenant : il ne sera plus jamais affiché.</p>
          <p>Identifiant : <span className="break-all font-mono">{nouveau.client_id}</span></p>
          <p>Secret : <span className="break-all font-mono">{nouveau.client_secret}</span></p>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" size="sm" onClick={() => copier(nouveau.client_secret)}>Copier le secret</Button>
            {copie ? <span className="text-xs">Copié.</span> : null}
            <Button type="button" size="sm" variant="ghost" onClick={() => setNouveau(null)}>J&apos;ai noté le secret</Button>
          </div>
        </div>
      ) : null}

      <form onSubmit={creer} className="flex flex-col gap-3">
        <div className="flex flex-col gap-2">
          <Label htmlFor={`svc-nom-${tenant}`}>Nom du compte</Label>
          <Input id={`svc-nom-${tenant}`} value={nom} maxLength={80} onChange={(e) => setNom(e.target.value)} placeholder="Synchro des contacts" />
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium">Apps et droits</legend>
          <p className="text-xs text-muted-foreground">Lecture : consulter. Écriture : créer et modifier. Cochez seulement ce dont le compte a besoin.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {APPS.map((a) => (
              <div key={a.cle} className="flex items-center justify-between gap-3 rounded border border-border p-2 text-sm">
                <span>{a.nom}</span>
                <span className="flex gap-3">
                  <label className="flex items-center gap-1">
                    <input type="checkbox" checked={choix[a.cle]?.lecture ?? false} onChange={() => basculer(a.cle, 'lecture')} /> Lecture
                  </label>
                  <label className="flex items-center gap-1">
                    <input type="checkbox" checked={choix[a.cle]?.ecriture ?? false} onChange={() => basculer(a.cle, 'ecriture')} /> Écriture
                  </label>
                </span>
              </div>
            ))}
          </div>
        </fieldset>
        <div className="flex justify-end">
          <Button type="submit">Créer le compte</Button>
        </div>
      </form>

      <div>
        <p className="text-sm font-medium">Comptes actifs</p>
        {comptes === null ? <p className="text-sm text-muted-foreground">Chargement…</p> : null}
        {comptes !== null && actifs.length === 0 ? <p className="text-sm text-muted-foreground">Aucun compte de service pour l&apos;instant.</p> : null}
        <ul className="mt-2 flex flex-col divide-y divide-border">
          {actifs.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <p className="text-sm font-medium">{c.nom}</p>
                <p className="break-all text-xs text-muted-foreground">{c.scopes.map((s) => s.replace('apps:', '').replace(':', ' · ')).join(', ')}</p>
                <p className="text-xs text-muted-foreground">{c.dernier_usage ? `Dernier usage le ${new Date(c.dernier_usage).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' })}` : 'Jamais utilisé'}</p>
              </div>
              <Button type="button" size="sm" variant="outline" onClick={() => revoquer(c)}>Révoquer</Button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
