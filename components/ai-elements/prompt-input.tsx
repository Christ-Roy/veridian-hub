"use client";

// Adapté de vercel/ai-elements (Apache-2.0, packages/elements/src/prompt-input.tsx et model-selector.tsx, branche main
// au 14/10/2026), réduit à la saisie d'une question et au choix du modèle (pas de pièces jointes ni d'outils de saisie).
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

export function PromptInput({
  valeur,
  onValeur,
  onSubmit,
  occupe,
  pied,
}: {
  valeur: string;
  onValeur: (v: string) => void;
  onSubmit: () => void;
  occupe: boolean;
  /** Sous la saisie : moteur et modèle en cours, toujours visibles. */
  pied?: ReactNode;
}) {
  return (
    <div className="border-t border-border">
      <form
        className="flex gap-2 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valeur.trim() || occupe) return;
          onSubmit();
        }}
      >
        <input
          className="h-9 flex-1 rounded-md border border-input bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground"
          value={valeur}
          onChange={(e) => onValeur(e.target.value)}
          placeholder="Votre question"
          aria-label="Votre question"
        />
        <Button type="submit" size="sm" disabled={occupe || !valeur.trim()}>
          Envoyer
        </Button>
      </form>
      {pied && <div className="flex items-center justify-between gap-2 px-3 pb-2 text-xs text-muted-foreground">{pied}</div>}
    </div>
  );
}

/** Le sélecteur de modèle n'apparaît que s'il y a le choix ; sinon le nom seul. */
export function ModelSelector({ valeur, options, onChange, className }: { valeur: string; options: string[]; onChange: (v: string) => void; className?: string }) {
  if (options.length < 2) return <span className={cn("truncate", className)}>{valeur}</span>;
  return (
    <Select value={valeur} onValueChange={onChange}>
      <SelectTrigger aria-label="Modèle" className={cn("h-7 w-auto max-w-full gap-2 px-2 text-xs", className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o} value={o} className="text-xs">
            {o}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
