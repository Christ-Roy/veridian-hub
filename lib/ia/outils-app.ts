/**
 * Outils, contexte et résultats de l'application appelante (Builder, CRM…) pour le moteur d'abonnement : format OpenAI
 * (`tools`, messages `system` et `role: "tool"`). Tout est borné ici, avant l'atelier ; l'atelier rebride pareil.
 */

export const OUTILS_MAX = 64;
export const OUTILS_OCTETS_MAX = 200_000;
export const CONTEXTE_MAX = 30_000;
export const HISTORIQUE_MAX = 20_000;
const RESULTAT_MAX = 20_000;
const NOM = /^[A-Za-z0-9_-]{1,64}$/;

export type OutilApp = { nom: string; description: string; parametres: Record<string, unknown> };
export type ResultatApp = { id: string; texte: string };

type Message = { role?: unknown; content?: unknown; tool_call_id?: unknown };

/** Le texte d'un message OpenAI (chaîne, ou blocs `text`). */
function texteDe(m: Message): string {
  if (typeof m.content === 'string') return m.content;
  if (Array.isArray(m.content)) return (m.content as { type?: unknown; text?: unknown }[]).map((p) => (p?.type === 'text' && typeof p.text === 'string' ? p.text : '')).join('\n');
  return '';
}

/** Les outils de l'app, dans l'ordre reçu : ceux qui n'ont pas un nom sûr, ou qui dépassent les bornes, sont écartés (comptés). */
export function outilsDeLApp(tools: unknown): { outils: OutilApp[]; ecartes: number } {
  if (!Array.isArray(tools)) return { outils: [], ecartes: 0 };
  const outils: OutilApp[] = [];
  let octets = 0;
  let ecartes = 0;
  for (const t of tools as { type?: unknown; function?: unknown }[]) {
    const fn = t?.type === 'function' ? (t.function as { name?: unknown; description?: unknown; parameters?: unknown } | undefined) : undefined;
    if (!fn || typeof fn.name !== 'string' || !NOM.test(fn.name)) {
      ecartes += 1;
      continue;
    }
    const description = typeof fn.description === 'string' ? fn.description.slice(0, 1000) : fn.name;
    const parametres =
      fn.parameters && typeof fn.parameters === 'object' && !Array.isArray(fn.parameters) ? (fn.parameters as Record<string, unknown>) : { type: 'object', properties: {} };
    const taille = Buffer.byteLength(JSON.stringify({ nom: fn.name, description, parametres }), 'utf8');
    if (outils.length >= OUTILS_MAX || octets + taille > OUTILS_OCTETS_MAX) {
      ecartes += 1;
      continue;
    }
    octets += taille;
    outils.push({ nom: fn.name, description, parametres });
  }
  return { outils, ecartes };
}

/** Les messages `system` (et `developer`) de l'app, mis bout à bout, bornés à 30 000 caractères. */
export function contexteDeLApp(messages: unknown): string {
  if (!Array.isArray(messages)) return '';
  return (messages as Message[])
    .filter((m) => m?.role === 'system' || m?.role === 'developer')
    .map(texteDe)
    .filter(Boolean)
    .join('\n\n')
    .slice(0, CONTEXTE_MAX);
}

/**
 * Les derniers échanges utiles d'un fil qui repart (session neuve) : utilisateur et assistant, sans la dernière question,
 * bornés à 20 000 caractères en gardant la fin.
 */
export function historiqueUtile(messages: unknown): string {
  if (!Array.isArray(messages)) return '';
  const liste = (messages as Message[]).filter((m) => m?.role === 'user' || m?.role === 'assistant');
  if (liste.length && liste[liste.length - 1].role === 'user') liste.pop();
  const lignes: string[] = [];
  let taille = 0;
  for (let i = liste.length - 1; i >= 0; i -= 1) {
    const ligne = `${liste[i].role === 'user' ? 'Utilisateur' : 'Assistant'} : ${texteDe(liste[i])}`;
    if (taille + ligne.length > HISTORIQUE_MAX) break;
    lignes.unshift(ligne);
    taille += ligne.length;
  }
  return lignes.join('\n');
}

/**
 * Les résultats d'outils qui terminent la requête (messages `role: "tool"` après le dernier message de l'assistant), ou
 * null si ce n'est pas une reprise.
 */
export function resultatsDeLApp(messages: unknown): ResultatApp[] | null {
  if (!Array.isArray(messages)) return null;
  const liste = messages as Message[];
  let i = liste.length;
  while (i > 0 && liste[i - 1]?.role === 'tool') i -= 1;
  if (i === liste.length) return null;
  return liste
    .slice(i)
    .map((m) => ({ id: typeof m.tool_call_id === 'string' ? m.tool_call_id : '', texte: texteDe(m).slice(0, RESULTAT_MAX) }))
    .filter((r) => r.id !== '');
}
