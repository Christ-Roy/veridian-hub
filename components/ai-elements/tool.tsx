"use client";

// Adapté de vercel/ai-elements (Apache-2.0, packages/elements/src/tool.tsx, branche main au 14/10/2026) :
// <details> natif à la place de Collapsible, <pre> à la place de CodeBlock (pas de dépendance nouvelle), jetons du Hub.
// Un appel d'outil : nom, état, arguments, résultat repliable, et l'autorisation demandée à l'humain.
import { ChevronDown, CheckCircle, Circle, Clock, Wrench, XCircle } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type EtatOutil =
  | "input-streaming"
  | "input-available"
  | "approval-requested"
  | "approval-responded"
  | "output-available"
  | "output-error"
  | "output-denied";

const libelles: Record<EtatOutil, string> = {
  "input-streaming": "En attente",
  "input-available": "En cours",
  "approval-requested": "Autorisation demandée",
  "approval-responded": "Autorisé",
  "output-available": "Terminé",
  "output-error": "Erreur",
  "output-denied": "Refusé",
};

const icones: Record<EtatOutil, ReactNode> = {
  "input-streaming": <Circle aria-hidden className="size-3.5" />,
  "input-available": <Clock aria-hidden className="size-3.5 animate-pulse" />,
  "approval-requested": <Clock aria-hidden className="size-3.5" />,
  "approval-responded": <CheckCircle aria-hidden className="size-3.5" />,
  "output-available": <CheckCircle aria-hidden className="size-3.5" />,
  "output-error": <XCircle aria-hidden className="size-3.5" />,
  "output-denied": <XCircle aria-hidden className="size-3.5" />,
};

export function EtatBadge({ etat }: { etat: EtatOutil }) {
  return (
    <span data-etat={etat} className={cn("inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground", etat === "output-error" && "bg-destructive/10 text-destructive", etat === "approval-requested" && "bg-primary/10 text-primary")}>
      {icones[etat]}
      {libelles[etat]}
    </span>
  );
}

export type ToolProps = {
  /** Nom de l'outil tel qu'il s'affiche (sans préfixe technique). */
  nom: string;
  etat: EtatOutil;
  /** Arguments envoyés à l'outil. */
  entree?: unknown;
  /** Résultat, rendu replié. */
  sortie?: unknown;
  /** Message d'erreur de l'outil. */
  erreur?: string;
  /** Présent seulement quand l'outil attend l'autorisation de l'utilisateur. */
  onAutoriser?: () => void;
  onRefuser?: () => void;
  className?: string;
};

function Bloc({ titre, children }: { titre: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <h4 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{titre}</h4>
      {children}
    </div>
  );
}

const pre = "max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted p-2 text-xs text-foreground";

export function Tool({ nom, etat, entree, sortie, erreur, onAutoriser, onRefuser, className }: ToolProps) {
  const attend = etat === "approval-requested" && onAutoriser && onRefuser;
  const aSortie = sortie !== undefined && sortie !== null;
  return (
    <details data-tool={nom} className={cn("group w-full rounded-md border border-border text-sm", className)} open={attend ? true : undefined}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-2.5 [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 items-center gap-2">
          <Wrench aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate font-medium">{nom}</span>
          <EtatBadge etat={etat} />
        </span>
        <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-3 border-t border-border p-2.5">
        {attend && (
          <div role="group" aria-label="Autorisation demandée" className="space-y-2 rounded-md border border-primary/40 bg-primary/5 p-2.5">
            <p className="font-medium">L&apos;assistant veut modifier vos données</p>
            <pre className={pre}>{JSON.stringify(entree ?? {}, null, 2)}</pre>
            <div className="flex gap-2">
              <Button size="sm" onClick={onAutoriser}>
                Autoriser
              </Button>
              <Button size="sm" variant="outline" onClick={onRefuser}>
                Refuser
              </Button>
            </div>
          </div>
        )}
        {entree !== undefined && (
          <Bloc titre="Arguments">
            <pre className={pre}>{JSON.stringify(entree, null, 2)}</pre>
          </Bloc>
        )}
        {(erreur || aSortie) && (
          <details className="rounded-md">
            <summary className="cursor-pointer text-xs font-medium text-muted-foreground">{erreur ? "Détail de l'erreur" : "Résultat"}</summary>
            <div className="mt-1">
              {erreur ? (
                <p className="rounded-md bg-destructive/10 p-2 text-xs text-destructive">{erreur}</p>
              ) : (
                <pre className={pre}>{typeof sortie === "string" ? sortie : JSON.stringify(sortie, null, 2)}</pre>
              )}
            </div>
          </details>
        )}
      </div>
    </details>
  );
}
