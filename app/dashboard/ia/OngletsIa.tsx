'use client';

// Deux onglets, MCP et CLI. L'onglet actif vit dans l'URL (`?onglet=mcp|cli`) : un lien direct ouvre le bon onglet, et le
// changement se fait sans recharger la page (replaceState, les autres paramètres sont gardés). Clavier : flèches, Début, Fin.
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

export type OngletIa = 'mcp' | 'cli';
const ONGLETS: { id: OngletIa; libelle: string }[] = [
  { id: 'mcp', libelle: 'Assistant IA (MCP)' },
  { id: 'cli', libelle: 'Terminal (CLI)' },
];

/** Valeur de `?onglet=` : seul `cli` ouvre le second onglet, tout le reste (absent, faux) ouvre MCP. */
export function ongletDepuisUrl(valeur: string | string[] | undefined): OngletIa {
  return (Array.isArray(valeur) ? valeur[0] : valeur) === 'cli' ? 'cli' : 'mcp';
}

export function OngletsIa({ ongletInitial, mcp, cli }: { ongletInitial: OngletIa; mcp: ReactNode; cli: ReactNode }) {
  const [actif, setActif] = useState<OngletIa>(ongletInitial);
  const refs = useRef<Record<OngletIa, HTMLButtonElement | null>>({ mcp: null, cli: null });

  function choisir(id: OngletIa) {
    setActif(id);
    try {
      const p = new URLSearchParams(window.location.search);
      p.set('onglet', id);
      window.history.replaceState(null, '', `${window.location.pathname}?${p.toString()}${window.location.hash}`);
    } catch {
      // Adresse non mise à jour (navigateur sans historique) : l'onglet change quand même.
    }
  }

  function auClavier(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    const dernier = ONGLETS.length - 1;
    const cible =
      e.key === 'ArrowRight' ? (index === dernier ? 0 : index + 1)
      : e.key === 'ArrowLeft' ? (index === 0 ? dernier : index - 1)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? dernier
      : null;
    if (cible === null) return;
    e.preventDefault();
    const id = ONGLETS[cible].id;
    choisir(id);
    refs.current[id]?.focus();
  }

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Façon d'utiliser Veridian" className="flex gap-1 border-b border-border">
        {ONGLETS.map((o, i) => {
          const selectionne = actif === o.id;
          return (
            <button
              key={o.id}
              ref={(el) => {
                refs.current[o.id] = el;
              }}
              type="button"
              role="tab"
              id={`onglet-${o.id}`}
              aria-selected={selectionne}
              aria-controls={`panneau-${o.id}`}
              tabIndex={selectionne ? 0 : -1}
              onClick={() => choisir(o.id)}
              onKeyDown={(e) => auClavier(e, i)}
              className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring ${
                selectionne ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              {o.libelle}
            </button>
          );
        })}
      </div>
      <div role="tabpanel" id="panneau-mcp" aria-labelledby="onglet-mcp" hidden={actif !== 'mcp'}>
        {mcp}
      </div>
      <div role="tabpanel" id="panneau-cli" aria-labelledby="onglet-cli" hidden={actif !== 'cli'}>
        {cli}
      </div>
    </div>
  );
}
