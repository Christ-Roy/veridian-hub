// Textes exacts des onglets « MCP » et « CLI » de /dashboard/ia. Une seule source : les composants et les tests les lisent ici.
// Adresse de la porte MCP : `liensInstallation().url` (lib/mcp/config.ts, AUTH_URL ou https://app.veridian.site).
// Adresse du CLI : contrat fixé avec la session CLI (VER-284), toujours l'origine publique du Hub.

export const ORIGINE_HUB = 'https://app.veridian.site';
export const NOM_MCP = 'veridian';
export const URL_CLI = `${ORIGINE_HUB}/cli/veridian.mjs`;
export const PAGE_CODE_CLI = `${ORIGINE_HUB}/oauth/device`;

export const COMMANDE_INSTALLATION_CLI = `curl -fsSL ${URL_CLI} -o ~/.local/bin/veridian && chmod +x ~/.local/bin/veridian`;

export type CommandeCli = { id: 'login' | 'whoami' | 'logout' | 'jeton'; titre: string; texte: string; explication: string };

export const COMMANDES_CLI: CommandeCli[] = [
  {
    id: 'login',
    titre: 'Se connecter',
    texte: 'veridian login',
    explication: `La commande affiche un code. Ouvrez ${PAGE_CODE_CLI}, saisissez ce code, puis validez.`,
  },
  { id: 'whoami', titre: 'Voir le compte connecté', texte: 'veridian whoami', explication: 'Affiche le compte avec lequel le terminal est connecté.' },
  { id: 'logout', titre: 'Se déconnecter', texte: 'veridian logout', explication: 'Coupe la connexion de ce terminal à Veridian.' },
  {
    id: 'jeton',
    titre: 'Obtenir un jeton pour un script',
    texte: 'veridian jeton crm',
    explication:
      "Remplacez crm par le nom de l'app voulue. Le jeton s'affiche dans le terminal : ne le collez jamais dans un dépôt ni dans un message.",
  },
];

/**
 * Configuration Codex, `~/.codex/config.toml`. Source : documentation officielle d'OpenAI Codex, MCP (lue le 11/12/2026 sur
 * learn.chatgpt.com/docs/extend/mcp?surface=cli, ancienne adresse developers.openai.com/codex/mcp, qui redirige) : table
 * `[mcp_servers.<nom>]`, clé `url` pour un serveur HTTP, `auth` vaut `oauth` par défaut, connexion par `codex mcp login <nom>`.
 */
export const CONFIG_CODEX = `[mcp_servers.${NOM_MCP}]\nurl = "${ORIGINE_HUB}/api/mcp"`;
export const COMMANDE_CODEX = `codex mcp add ${NOM_MCP} --url ${ORIGINE_HUB}/api/mcp`;
export const COMMANDE_CODEX_LOGIN = `codex mcp login ${NOM_MCP}`;
