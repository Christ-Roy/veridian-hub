/**
 * Le moteur et le modèle en cours, affichés dans la fenêtre « Mon IA » (docs/MON-IA.md). Lus côté serveur : la clé
 * ne sort jamais de ce module, seul le nom du fournisseur, le modèle et la liste de modèles de chat sont rendus.
 */
import { cleEnClair, FOURNISSEURS, moteurActif, type Fournisseur } from './branchements';
import { modelesDuFournisseur } from './modeles';

/** Sérialisable (passe du serveur au composant client). */
export type MoteurAffiche =
  | { type: 'abonnement'; libelle: string }
  | { type: 'cle'; fournisseur: Fournisseur; libelle: string; modele: string; modeles: string[] };

type Db = Parameters<typeof moteurActif>[0];

/** Familles de modèles de chat par fournisseur. OpenRouter n'a pas de sélecteur : sa liste n'est pas filtrable sûrement. */
const CHAT: Partial<Record<Fournisseur, RegExp>> = {
  anthropic: /^claude-/,
  openai: /^gpt-\d/,
  mistral: /^mistral-(large|medium|small)/,
};
const HORS_CHAT = /embed|audio|realtime|image|transcribe|tts|moderation|ocr|codex|search|instruct|davinci|babbage/i;
const MAX_OPTIONS = 12;

/** Les modèles de chat proposés pour cette clé ; le modèle branché y figure toujours. Sans liste, un seul. */
export async function modelesChat(fournisseur: Fournisseur, cle: string, courant: string): Promise<string[]> {
  const re = CHAT[fournisseur];
  if (!re) return [courant];
  const ids = await modelesDuFournisseur(fournisseur, cle).catch(() => null);
  if (!ids) return [courant];
  const choix = ids.filter((id) => re.test(id) && !HORS_CHAT.test(id)).sort().reverse().slice(0, MAX_OPTIONS);
  return Array.from(new Set([courant, ...choix]));
}

/** Le moteur du compte, pour l'affichage. Null : aucun moteur (la fenêtre n'a pas de quoi répondre). */
export async function moteurAffiche(db: Db, hubUserId: string): Promise<MoteurAffiche | null> {
  const moteur = await moteurActif(db, hubUserId);
  if (!moteur) return null;
  if (moteur === 'claude-code-abonnement') return { type: 'abonnement', libelle: 'Claude · votre abonnement' };
  const b = await cleEnClair(db, hubUserId).catch(() => null);
  if (!b) return null;
  const modeles = await modelesChat(b.fournisseur, b.cle, b.modele);
  return { type: 'cle', fournisseur: b.fournisseur, libelle: `${FOURNISSEURS[b.fournisseur].nom} · clé API`, modele: b.modele, modeles };
}
