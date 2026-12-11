'use client';

import { ExternalLink } from 'lucide-react';

import { Button } from '@/components/ui/button';
import type { LiensInstallation } from '@/lib/mcp/liens-installation';

function Lien({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Button asChild size="sm">
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
        <ExternalLink className="size-4" />
      </a>
    </Button>
  );
}

/**
 * Boutons « Ajouter à … » de la porte MCP. Claude, Cursor et VS Code ont un lien qui préremplit ;
 * ChatGPT n'en a pas, son étape est lue à côté. L'adresse et les procédures sont dans le panneau MCP.
 */
export function ConnecterAssistant({ liens }: { liens: LiensInstallation }) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Lien href={liens.claude}>Ajouter à Claude</Lien>
        <Lien href={liens.chatgpt}>Ouvrir ChatGPT</Lien>
        <Lien href={liens.cursor}>Ajouter à Cursor</Lien>
        <Lien href={liens.vscode}>Ajouter à VS Code</Lien>
      </div>
      <p className="text-sm text-muted-foreground">
        Claude, Cursor et VS Code s&apos;ouvrent avec Veridian déjà renseigné : confirmez, puis connectez-vous et
        autorisez. {liens.instructions.chatgpt}
      </p>
    </div>
  );
}
