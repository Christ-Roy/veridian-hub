"use client";

// Adapté de vercel/ai-elements (Apache-2.0, packages/elements/src/conversation.tsx, branche main au 14/10/2026) :
// défilement qui suit la fin tant que la personne n'a pas remonté (sans use-stick-to-bottom : pas de dépendance nouvelle).
import { cn } from "@/lib/utils";
import { type ComponentProps, useEffect, useRef } from "react";

export function Conversation({ className, children, ...props }: ComponentProps<"div">) {
  const ref = useRef<HTMLDivElement>(null);
  const colle = useRef(true);

  // Après chaque rendu, on reste en bas si la personne y était.
  useEffect(() => {
    const el = ref.current;
    if (el && colle.current) el.scrollTop = el.scrollHeight;
  });

  return (
    <div
      ref={ref}
      role="log"
      aria-live="polite"
      onScroll={() => {
        const el = ref.current;
        if (el) colle.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
      }}
      className={cn("flex-1 space-y-3 overflow-y-auto p-4 text-sm", className)}
      {...props}
    >
      {children}
    </div>
  );
}

export function ConversationEmptyState({ className, ...props }: ComponentProps<"p">) {
  return <p className={cn("text-muted-foreground", className)} {...props} />;
}
