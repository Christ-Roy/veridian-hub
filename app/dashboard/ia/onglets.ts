// Onglets de /dashboard/ia, hors de tout composant client : la page serveur les lit (12/12, la page tombait en erreur quand
// `ongletDepuisUrl` vivait dans OngletsIa.tsx, fichier 'use client' : Next interdit d'appeler une fonction client côté serveur).
export type OngletIa = 'mcp' | 'cli' | 'kit';

/** Valeur de `?onglet=` : `cli` ouvre le terminal, `kit` le kit agent, tout le reste (absent, faux) ouvre MCP. */
export function ongletDepuisUrl(valeur: string | string[] | undefined): OngletIa {
  const v = Array.isArray(valeur) ? valeur[0] : valeur;
  return v === 'cli' || v === 'kit' ? v : 'mcp';
}
