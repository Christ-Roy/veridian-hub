import { COMMANDE_INSTALLATION_CLI, COMMANDES_CLI, PAGE_CODE_CLI } from './commandes';
import { Copier } from './Copier';

/** Onglet « CLI » : le programme `veridian` pour un terminal ou un script. Chaque commande se copie seule. */
export function PanneauCli() {
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Le programme <code>veridian</code> vous permet d&apos;utiliser Veridian depuis un terminal, ou de donner un accès à un
        script. Rien à installer d&apos;autre.
      </p>

      <section aria-labelledby="cli-installation" className="space-y-2">
        <h3 id="cli-installation" className="text-sm font-medium">
          1. Installer
        </h3>
        <p className="text-sm text-muted-foreground">Ouvrez un terminal, copiez cette ligne et collez-la. Si la commande veridian reste introuvable, ajoutez ~/.local/bin à votre PATH.</p>
        <div className="flex flex-col items-start gap-2">
          <pre className="max-w-full overflow-x-auto rounded bg-muted px-2 py-1 text-xs">{COMMANDE_INSTALLATION_CLI}</pre>
          <Copier texte={COMMANDE_INSTALLATION_CLI} libelle="Copier l'installation" />
        </div>
      </section>

      <section aria-labelledby="cli-commandes" className="space-y-4">
        <h3 id="cli-commandes" className="text-sm font-medium">
          2. Utiliser
        </h3>
        <p className="text-sm text-muted-foreground">
          Pour la connexion, la page de validation est <a className="underline" href={PAGE_CODE_CLI}>{PAGE_CODE_CLI}</a>.
        </p>
        <ul className="space-y-4">
          {COMMANDES_CLI.map((c) => (
            <li key={c.id} className="space-y-2 text-sm">
              <p className="font-medium">{c.titre}</p>
              <p className="text-muted-foreground">{c.explication}</p>
              <div className="flex flex-wrap items-center gap-2">
                <code className="rounded bg-muted px-2 py-1 text-xs break-all">{c.texte}</code>
                <Copier texte={c.texte} libelle={`Copier : ${c.texte}`} />
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
