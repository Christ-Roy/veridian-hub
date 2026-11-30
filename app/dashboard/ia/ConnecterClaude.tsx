'use client';

// « Connecter Claude » (VER-278, Robert 29/11, docs/MON-IA.md « Le contrat Connecter Claude pour les apps ») : la seule entrée
// IA. Le clic de l'utilisateur crée l'atelier de son espace, puis enchaîne sur le parcours de code : il se connecte lui-même
// chez Anthropic et recolle le code affiché, tapé tel quel dans le binaire officiel. Veridian ne voit ni son mot de passe ni
// son jeton. Rien ne part au simple chargement de la page, même arrivé d'une app par `?connecter=claude` : l'initiative
// reste à l'utilisateur.
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { messageEchec } from './MonAbonnement';

export type EtatClaude = 'rien' | 'naissance' | 'a_connecter' | 'connecte' | 'coupe';
type Statut = { connecte?: boolean; email?: string | null; abonnement?: string | null; url?: string; error?: string; etat?: string };

const ATTENTE_MAX_MS = 5 * 60_000;
const PAS_MS = 3_000;

async function poster(url: string, corps: Record<string, unknown>) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) });
  return { ok: r.ok, j: (await r.json().catch(() => ({}))) as Statut };
}

export function ConnecterClaude(props: {
  tenantId: string;
  etat: EtatClaude;
  /** Arrivé d'une app (`?connecter=claude&app=…`) : on le dit, sans rien lancer avant le clic. */
  demandeePar?: string | null;
  /** Adresse de retour vers l'app, déjà validée côté serveur (origine d'une app déclarée). */
  retour?: string | null;
}) {
  const [etat, setEtat] = useState<EtatClaude>(props.etat);
  const [url, setUrl] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const [compte, setCompte] = useState<Statut | null>(null);
  const actif = useRef(true);
  useEffect(() => () => void (actif.current = false), []);

  const echec = (code: string | undefined, etape: 'debut' | 'code' | 'atelier') => setMessage(`${messageEchec(code, etape)}${code ? ` (code : ${code})` : ''}`);

  async function debutCode(essais = 3): Promise<void> {
    const { ok, j } = await poster('/api/ia/abonnement', { action: 'debut', tenant_id: props.tenantId });
    // L'atelier vient de se fermer (« Débrancher et fermer » puis « Connecter Claude » aussitôt, Robert 30/11) : on le fait
    // renaître et on reprend, sans nouveau clic ; trois essais espacés de 3 s (l'atelier qui sort reste inscrit quelques secondes).
    if (j.error === 'atelier_a_renaitre' && essais > 0) {
      await new Promise((r) => setTimeout(r, PAS_MS));
      return naitre(essais - 1);
    }
    if (!ok || !j.url) return echec(j.error, 'debut');
    setUrl(j.url);
  }

  /** Demande la naissance (idempotente), puis ouvre le parcours de code dès que l'atelier répond. */
  async function naitre(essais = 3): Promise<void> {
    const { ok, j } = await poster('/api/ia/atelier/connecter', { tenant_id: props.tenantId });
    if (!ok) return echec(j.error, 'atelier');
    if (j.etat === 'ne') {
      setEtat('a_connecter');
      return debutCode(essais);
    }
    setEtat('naissance');
    return attendreNaissance();
  }

  /** L'atelier naît : l'écran relit l'état (sans rien créer) jusqu'à ce qu'il réponde, puis ouvre le parcours de code. */
  async function attendreNaissance() {
    const debut = Date.now();
    let relances = 3;
    while (actif.current && Date.now() - debut < ATTENTE_MAX_MS) {
      await new Promise((r) => setTimeout(r, PAS_MS));
      const r = await fetch(`/api/ia/atelier/connecter?tenant_id=${encodeURIComponent(props.tenantId)}`).catch(() => null);
      const j = ((await r?.json().catch(() => ({}))) ?? {}) as Statut;
      if (j.etat === 'ne') {
        setEtat('a_connecter');
        return debutCode();
      }
      // « rien » : l'atelier attendu était celui qui se fermait (« Débrancher et fermer » puis « Connecter Claude » aussitôt,
      // cas 63 rouge le 30/11) ; il est sorti sans renaître. On redemande la naissance (idempotente), trois fois au plus.
      if (j.etat === 'rien' && relances > 0) {
        relances -= 1;
        const n = await poster('/api/ia/atelier/connecter', { tenant_id: props.tenantId });
        if (n.ok && n.j.etat === 'ne') {
          setEtat('a_connecter');
          return debutCode();
        }
        continue;
      }
      if (r && !r.ok && r.status !== 429) return echec(j.error, 'atelier');
    }
    if (actif.current) setMessage("La préparation prend plus de temps que prévu. Recliquez sur « Connecter Claude » dans quelques minutes.");
  }

  async function connecter() {
    setEnvoi(true);
    setMessage(null);
    try {
      if (etat === 'a_connecter') return await debutCode();
      await naitre();
    } finally {
      setEnvoi(false);
    }
  }

  async function valider(e: React.FormEvent) {
    e.preventDefault();
    setEnvoi(true);
    const { ok, j } = await poster('/api/ia/abonnement', { action: 'code', code, tenant_id: props.tenantId });
    setCode('');
    setEnvoi(false);
    if (!ok || !j.connecte) return echec(j.error, 'code');
    setUrl(null);
    setCompte(j);
    setEtat('connecte');
    setMessage('Claude est connecté.');
    if (props.retour) window.location.assign(props.retour);
  }

  async function fermer() {
    setEnvoi(true);
    const { ok, j } = await poster('/api/ia/atelier/fermer', { tenant_id: props.tenantId });
    setEnvoi(false);
    if (!ok) return echec(j.error, 'atelier');
    setCompte(null);
    setEtat('rien');
    setMessage('Claude est débranché.');
  }

  if (etat === 'coupe') return <p className="text-sm text-muted-foreground">{messageEchec('atelier_coupe', 'atelier')}</p>;

  if (etat === 'connecte') {
    return (
      <div className="space-y-3 text-sm">
        <div className="flex items-center justify-between gap-4">
          <p>
            Claude est connecté{compte?.email ? ` (${compte.email})` : ''}
            {compte?.abonnement ? `, ${compte.abonnement}` : ''}.
          </p>
          <Button type="button" variant="outline" size="sm" onClick={fermer} disabled={envoi}>
            Débrancher et fermer
          </Button>
        </div>
        {props.retour && (
          <a className="underline" href={props.retour}>
            Revenir à {props.demandeePar ?? "l'app"}
          </a>
        )}
        {message && <p>{message}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted-foreground">
        Votre abonnement Claude (Pro, Max…) fait répondre l&apos;assistant de vos apps Veridian, sur votre compte. Vous vous
        connectez vous-même chez Anthropic ; Veridian ne voit jamais votre mot de passe.
      </p>
      {props.demandeePar && !url && <p>{props.demandeePar} vous propose de connecter Claude.</p>}
      {etat === 'naissance' && !envoi && !url && <p>Votre espace Claude est en préparation : cliquez pour reprendre.</p>}
      {!url ? (
        <Button type="button" data-veridian-ia="connecter-claude" onClick={connecter} disabled={envoi}>
          {envoi ? (etat === 'naissance' ? 'Préparation de votre espace Claude…' : 'Préparation…') : 'Connecter Claude'}
        </Button>
      ) : (
        <form onSubmit={valider} className="space-y-2" autoComplete="off">
          <p>
            1.{' '}
            <a className="underline" href={url} target="_blank" rel="noopener noreferrer">
              Ouvrez la page de connexion d&apos;Anthropic
            </a>{' '}
            et connectez-vous avec le compte de votre abonnement.
          </p>
          <p>2. Collez ici le code qu&apos;Anthropic vous affiche :</p>
          <div className="flex gap-2">
            <Input value={code} onChange={(e) => setCode(e.target.value)} aria-label="Code de connexion" autoComplete="off" />
            <Button type="submit" disabled={envoi || code.trim().length < 8}>
              Valider
            </Button>
          </div>
        </form>
      )}
      {message && <p>{message}</p>}
    </div>
  );
}
