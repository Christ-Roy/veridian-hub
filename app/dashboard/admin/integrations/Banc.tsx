'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export type AppelVu = {
  id: string;
  heure: string;
  quoi: string;
  fournisseur: string;
  ok: boolean;
  erreur: string | null;
  appels: { methode: string; route: string; statut: number | null; duree_ms: number; erreur: string | null }[];
};

type FournisseurVu = {
  cle: string;
  nom: string;
  configure: boolean;
  usages: { cle: string; accorde: boolean }[];
  enAttente: string[];
  essais: { cle: string; nom: string; usage: string | null }[];
  connexion: { compte: string | null; etat: string; scopes: string[]; expireLe: string | null; expire: boolean; depuis: string; renouvele: string | null } | null;
};

type Resultat = { ok: boolean; resume: string; erreur?: string; appels: AppelVu['appels'] };

const USAGES: Record<string, string> = { mail: 'Mail', agenda: 'Agenda', contacts: 'Contacts', fichiers: 'Fichiers', searchconsole: 'Search Console', profil: 'Profil' };
const ERREURS: Record<string, string> = {
  absent: 'Pas connecté pour cet espace.',
  a_rebrancher: 'Le fournisseur a refusé le renouvellement : reconnectez.',
  usage_non_accorde: 'Cet usage n’a pas été accordé : connectez-le.',
  indisponible: 'Le fournisseur ne répond pas, ou le client OAuth n’est pas posé.',
  non_configure: 'Identifiant et secret du client OAuth absents du job.',
};

async function appeler(corps: object): Promise<{ ok: boolean; json: Record<string, unknown> }> {
  const r = await fetch('/api/admin/integrations', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps) });
  return { ok: r.ok, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
}

function Fournisseur({ f, tenantId, onFait }: { f: FournisseurVu; tenantId: string; onFait: () => void }) {
  const ouverts = f.usages.map((u) => u.cle).filter((u) => !f.enAttente.includes(u));
  const [choisis, setChoisis] = useState<string[]>(ouverts);
  const [enCours, setEnCours] = useState<string | null>(null);
  const [resultats, setResultats] = useState<Record<string, Resultat>>({});

  const connecter = async () => {
    setEnCours('connecter');
    const r = await appeler({ action: 'connecter', fournisseur: f.cle, tenantId, usages: choisis });
    setEnCours(null);
    if (r.ok && typeof r.json.url === 'string') window.location.assign(r.json.url);
    else toast.error(ERREURS[String(r.json.error)] ?? `Refus : ${String(r.json.error ?? 'inconnu')}`);
  };
  const essayer = async (essai: string) => {
    setEnCours(essai);
    const r = await appeler({ action: 'essai', fournisseur: f.cle, tenantId, essai });
    setEnCours(null);
    setResultats((x) => ({ ...x, [essai]: r.json as unknown as Resultat }));
    onFait();
  };
  const deconnecter = async () => {
    if (!window.confirm(`Effacer la connexion ${f.nom} de cet espace ? Les apps perdent leur jeton jusqu’à la prochaine connexion.`)) return;
    setEnCours('deconnecter');
    await appeler({ action: 'deconnecter', fournisseur: f.cle, tenantId });
    setEnCours(null);
    onFait();
  };

  const c = f.connexion;
  return (
    <Card data-testid={`integration-${f.cle}`}>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle className="text-base">{f.nom}</CardTitle>
          {!f.configure && <Badge variant="destructive">Client OAuth absent du job</Badge>}
          {c ? (
            <Badge variant={c.etat === 'active' ? 'default' : 'destructive'} data-testid="etat">{c.etat === 'active' ? 'Connecté' : 'À rebrancher'}</Badge>
          ) : (
            <Badge variant="outline" data-testid="etat">Non connecté</Badge>
          )}
        </div>
        <CardDescription>
          {c ? (
            <span>
              Compte <strong>{c.compte ?? 'sans adresse'}</strong>, connecté le {c.depuis}. Jeton d’accès {c.expire ? 'expiré le' : 'valable jusqu’au'} {c.expireLe ?? '?'} ;
              dernier renouvellement : {c.renouvele ?? 'aucun depuis la connexion'}.
            </span>
          ) : (
            'Aucun compte relié à cet espace.'
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <div className="space-y-2">
          <p className="font-medium">Usages</p>
          <div className="flex flex-wrap gap-3">
            {f.usages.map((u) => (
              <label key={u.cle} className="flex items-center gap-1.5">
                <input type="checkbox" checked={choisis.includes(u.cle)} onChange={(e) => setChoisis((x) => (e.target.checked ? [...x, u.cle] : x.filter((y) => y !== u.cle)))} />
                {USAGES[u.cle] ?? u.cle}
                {u.accorde && <Badge variant="secondary">accordé</Badge>}
              </label>
            ))}
            {f.enAttente.map((u) => (
              <span key={u} className="text-muted-foreground">
                {USAGES[u] ?? u} : en attente d’Infomaniak
              </span>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={connecter} disabled={!f.configure || choisis.length === 0 || enCours !== null} data-testid="connecter">
              {enCours === 'connecter' ? 'Ouverture…' : c ? 'Reconnecter ou ajouter des usages' : 'Connecter'}
            </Button>
            {c && (
              <Button size="sm" variant="outline" onClick={deconnecter} disabled={enCours !== null}>
                Déconnecter
              </Button>
            )}
          </div>
          {c && (
            <details className="text-xs text-muted-foreground">
              <summary>Portées accordées ({c.scopes.length})</summary>
              <p className="mt-1 break-all font-mono">{c.scopes.join(' ')}</p>
            </details>
          )}
        </div>
        <div className="space-y-2">
          <p className="font-medium">Essais réels</p>
          <div className="flex flex-wrap gap-2">
            {f.essais.map((e) => (
              <Button key={e.cle} size="sm" variant="secondary" onClick={() => essayer(e.cle)} disabled={!c || enCours !== null} data-testid={`essai-${e.cle}`}>
                {enCours === e.cle ? 'En cours…' : e.nom}
              </Button>
            ))}
          </div>
          {f.essais.map((e) => {
            const r = resultats[e.cle];
            if (!r) return null;
            return (
              <div key={e.cle} className={`rounded border p-2 ${r.ok ? 'border-green-600/40' : 'border-destructive/50'}`} data-testid={`resultat-${e.cle}`}>
                <p>
                  <strong>{e.nom} :</strong> {r.ok ? r.resume : `échec, ${ERREURS[r.erreur ?? ''] ?? r.erreur ?? 'inconnu'}`}
                </p>
                {r.appels?.map((a, i) => (
                  <p key={i} className="font-mono text-xs text-muted-foreground">
                    {a.methode} {a.route} → {a.statut ?? 'sans réponse'} en {a.duree_ms} ms{a.erreur ? ` (${a.erreur})` : ''}
                  </p>
                ))}
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

export function Banc({ tenantId, fournisseurs, journal, retour }: { tenantId: string; fournisseurs: FournisseurVu[]; journal: AppelVu[]; retour: { fournisseur: string; statut: string } | null }) {
  const router = useRouter();
  const onFait = () => router.refresh();
  return (
    <div className="space-y-6">
      {retour && (
        <Card role="status" data-testid="retour-consentement" className={retour.statut === 'ok' ? 'border-green-600/40' : 'border-destructive/50'}>
          <CardContent className="py-3 text-sm">
            {retour.fournisseur} : {retour.statut === 'ok' ? 'connexion enregistrée.' : retour.statut === 'refus' ? 'consentement refusé, rien n’a été gardé.' : 'la connexion a échoué (voir le journal du Hub, tag [fournisseur]).'}
          </CardContent>
        </Card>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        {fournisseurs.map((f) => (
          <Fournisseur key={f.cle} f={f} tenantId={tenantId} onFait={onFait} />
        ))}
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Journal</CardTitle>
          <CardDescription>Chaque connexion, renouvellement et essai de cet espace : heure, route, code HTTP, durée, erreur. Aucun jeton, aucun contenu.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs" data-testid="journal">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3">Heure</th>
                  <th className="py-1 pr-3">Fournisseur</th>
                  <th className="py-1 pr-3">Quoi</th>
                  <th className="py-1 pr-3">Appels</th>
                  <th className="py-1">Erreur</th>
                </tr>
              </thead>
              <tbody>
                {journal.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-2 text-muted-foreground">Rien encore.</td>
                  </tr>
                )}
                {journal.map((l) => (
                  <tr key={l.id} className="border-t align-top">
                    <td className="whitespace-nowrap py-1 pr-3">{l.heure}</td>
                    <td className="py-1 pr-3">{l.fournisseur}</td>
                    <td className={`py-1 pr-3 ${l.ok ? '' : 'text-destructive'}`}>{l.quoi}</td>
                    <td className="py-1 pr-3 font-mono">
                      {l.appels.map((a, i) => (
                        <div key={i}>
                          {a.methode} {a.route} → {a.statut ?? '-'} · {a.duree_ms} ms
                        </div>
                      ))}
                    </td>
                    <td className="py-1 text-destructive">{l.erreur ?? l.appels.find((a) => a.erreur)?.erreur ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
