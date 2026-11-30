"use client";

// Adapté de vercel/ai-elements (Apache-2.0, packages/elements/src/shimmer.tsx et loader, branche main au 14/10/2026) :
// trois points animés, annoncés aux lecteurs d'écran.
import { cn } from "@/lib/utils";

export function Loader({ className, libelle = "Réponse en cours" }: { className?: string; libelle?: string }) {
  return (
    <span role="status" className={cn("inline-flex items-center gap-1", className)}>
      {[0, 1, 2].map((i) => (
        <span key={i} aria-hidden className="size-1.5 animate-pulse rounded-full bg-muted-foreground" style={{ animationDelay: `${i * 150}ms` }} />
      ))}
      <span className="sr-only">{libelle}</span>
    </span>
  );
}
