import { Copier } from './Copier';

/** Phrase exacte qu'un client colle dans son agent (VER-285). Une seule source : le test la lit ici. */
export const PANNEAU_KIT_PHRASE = 'Installe le kit Veridian : lis https://app.veridian.site/llms.txt';
export const PANNEAU_KIT_LIEN = 'https://app.veridian.site/llms.txt';

/** Onglet « Kit agent » : une phrase à coller dans Claude Code, Codex, Gemini CLI ou Cursor, et l'agent fait le reste. */
export function PanneauKit() {
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Collez cette phrase dans votre agent (Claude Code, Codex, Gemini CLI ou Cursor). Il installe la commande veridian, vous
        demande de confirmer la connexion, puis branche vos apps et ses skills.
      </p>

      <section aria-labelledby="kit-phrase" className="space-y-2">
        <h3 id="kit-phrase" className="text-sm font-medium">
          1. Copier la phrase
        </h3>
        <div className="flex flex-col items-start gap-2">
          <pre className="max-w-full overflow-x-auto whitespace-pre-wrap rounded bg-muted px-2 py-1 text-xs">{PANNEAU_KIT_PHRASE}</pre>
          <Copier texte={PANNEAU_KIT_PHRASE} libelle="Copier la phrase" />
        </div>
      </section>

      <section aria-labelledby="kit-lien" className="space-y-2 text-sm text-muted-foreground">
        <h3 id="kit-lien" className="text-sm font-medium text-foreground">
          2. Ce que fait le kit
        </h3>
        <p>Il installe la commande veridian, la connecte à votre compte, écrit vos skills et branche la porte MCP de vos assistants.</p>
        <p>
          La marche à suivre complète, lisible par un agent : <a className="underline" href={PANNEAU_KIT_LIEN}>{PANNEAU_KIT_LIEN}</a>
        </p>
      </section>
    </div>
  );
}
