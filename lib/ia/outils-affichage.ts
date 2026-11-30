/**
 * Nom d'un outil tel qu'il s'affiche dans la fenêtre « Mon IA » (sans dépendance serveur : lu côté navigateur aussi).
 * L'atelier appelle nos outils par la porte MCP (`mcp__veridian__<outil>`) ; `executer_outil` porte le nom réel de
 * l'outil d'app dans son entrée, qu'on affiche à la place.
 */
export function nomAffiche(nom: string): string {
  return nom.replace(/^mcp__[a-z0-9_-]+__/i, '');
}

/** Ce que l'utilisateur voit d'un appel : le nom réel de l'outil d'app et ses arguments. */
export function nomEtArguments(nom: string, entree: unknown): { nom: string; arguments: unknown } {
  const base = nomAffiche(nom);
  if (base === 'executer_outil' && entree && typeof entree === 'object' && typeof (entree as { nom?: unknown }).nom === 'string') {
    const e = entree as { nom: string; arguments?: unknown };
    return { nom: e.nom, arguments: e.arguments ?? {} };
  }
  return { nom: base, arguments: entree ?? {} };
}
