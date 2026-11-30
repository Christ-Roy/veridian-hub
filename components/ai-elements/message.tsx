"use client";

// Adapté de vercel/ai-elements (Apache-2.0, packages/elements/src/message.tsx, branche main au 14/10/2026) :
// réponse rendue en Markdown par Streamdown (vercel/streamdown 2.7.1, Apache-2.0 : HTML nettoyé par rehype-sanitize, liens
// durcis par rehype-harden, Markdown incomplet du flux toléré), couleurs par jetons du Hub.
import { cn } from "@/lib/utils";
import type { ComponentProps } from "react";
import { Streamdown } from "streamdown";

export type MessageProps = ComponentProps<"div"> & { from: "user" | "assistant" };

export function Message({ from, className, ...props }: MessageProps) {
  return <div data-role={from} className={cn("flex w-full", from === "user" ? "justify-end" : "justify-start", className)} {...props} />;
}

export function MessageContent({ from, className, ...props }: ComponentProps<"div"> & { from: "user" | "assistant" }) {
  return (
    <div
      className={cn(
        "max-w-[85%] text-sm",
        from === "user" ? "rounded-lg bg-primary px-3 py-2 text-primary-foreground" : "w-full text-foreground",
        className,
      )}
      {...props}
    />
  );
}

/** Le texte d'une réponse, en Markdown (titres, listes, gras, tableaux, code). Robert, 30/11 : les « ** » s'affichaient tels quels. */
export function Response({ className, children }: { className?: string; children: string }) {
  return (
    <Streamdown className={cn("break-words text-sm [&_pre]:overflow-x-auto [&_table]:block [&_table]:overflow-x-auto", className)} parseIncompleteMarkdown>
      {children}
    </Streamdown>
  );
}
