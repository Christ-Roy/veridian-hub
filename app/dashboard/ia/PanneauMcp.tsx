import type { LiensInstallation } from '@/lib/mcp/liens-installation';

import { COMMANDE_CODEX, COMMANDE_CODEX_LOGIN, CONFIG_CODEX } from './commandes';
import { ConnecterAssistant } from './ConnecterAssistant';
import { Copier } from './Copier';

/** Onglet « MCP » : une adresse pour tous les assistants, puis la procédure de chacun. */
export function PanneauMcp({ liens, appsPorte }: { liens: LiensInstallation; appsPorte: { appKey: string; label: string }[] }) {
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Un seul branchement, sans clé : connectez-vous, autorisez, et votre IA travaille dans toutes vos apps Veridian.
      </p>

      {appsPorte.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Apps ouvertes à votre IA">
          {appsPorte.map((a) => (
            <li key={a.appKey} className="rounded-md border border-border px-2 py-1 text-xs">
              {a.label}
            </li>
          ))}
        </ul>
      )}

      <section aria-labelledby="mcp-adresse" className="space-y-2">
        <h3 id="mcp-adresse" className="text-sm font-medium">
          L&apos;adresse à donner à votre assistant
        </h3>
        <div className="flex flex-wrap items-center gap-2">
          <code className="rounded bg-muted px-2 py-1 text-xs break-all">{liens.url}</code>
          <Copier texte={liens.url} libelle="Copier l'adresse" />
        </div>
      </section>

      <ConnecterAssistant liens={liens} />

      <section aria-labelledby="mcp-procedures" className="space-y-4">
        <h3 id="mcp-procedures" className="text-sm font-medium">
          La procédure, selon votre assistant
        </h3>

        <div className="space-y-2 text-sm">
          <h4 className="font-medium">Claude (claude.ai et Claude Desktop)</h4>
          <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
            <li>Ouvrez Personnaliser, puis Connecteurs.</li>
            <li>Cliquez sur « + Ajouter », puis « Ajouter un connecteur personnalisé ».</li>
            <li>Collez l&apos;adresse ci-dessus, cliquez sur « Continuer », puis sur « Ajouter ».</li>
          </ol>
        </div>

        <div className="space-y-2 text-sm">
          <h4 className="font-medium">Claude Code (terminal)</h4>
          <p className="text-muted-foreground">Collez cette commande, puis tapez /mcp dans Claude Code pour vous connecter.</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="rounded bg-muted px-2 py-1 text-xs break-all">{liens.claudeCode}</code>
            <Copier texte={liens.claudeCode} libelle="Copier la commande" />
          </div>
        </div>

        <div className="space-y-2 text-sm">
          <h4 className="font-medium">ChatGPT</h4>
          <p className="text-muted-foreground">{liens.instructions.chatgpt}</p>
        </div>

        <div className="space-y-2 text-sm">
          <h4 className="font-medium">Cursor et VS Code</h4>
          <p className="text-muted-foreground">Utilisez le bouton « Ajouter à Cursor » ou « Ajouter à VS Code » ci-dessus, puis confirmez.</p>
        </div>

        <div className="space-y-2 text-sm">
          <h4 className="font-medium">Codex (OpenAI, terminal)</h4>
          <ol className="list-decimal space-y-2 pl-5 text-muted-foreground">
            <li>
              Collez cette commande :
              <span className="mt-1 flex flex-wrap items-center gap-2">
                <code className="rounded bg-muted px-2 py-1 text-xs break-all">{COMMANDE_CODEX}</code>
                <Copier texte={COMMANDE_CODEX} libelle="Copier la commande Codex" />
              </span>
            </li>
            <li>
              Ou ajoutez ce bloc à votre fichier <code>~/.codex/config.toml</code> :
              <span className="mt-1 flex flex-col items-start gap-2">
                <pre className="overflow-x-auto rounded bg-muted px-2 py-1 text-xs">{CONFIG_CODEX}</pre>
                <Copier texte={CONFIG_CODEX} libelle="Copier le bloc" />
              </span>
            </li>
            <li>
              Connectez-vous ensuite :
              <span className="mt-1 flex flex-wrap items-center gap-2">
                <code className="rounded bg-muted px-2 py-1 text-xs break-all">{COMMANDE_CODEX_LOGIN}</code>
                <Copier texte={COMMANDE_CODEX_LOGIN} libelle="Copier la connexion" />
              </span>
            </li>
          </ol>
        </div>
      </section>
    </div>
  );
}
