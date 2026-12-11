/**
 * Les modèles du chat natif de Twenty (docs/MON-IA.md, « Quel modèle répond »). BYO key : le modèle demandé est
 * honoré s'il appartient au fournisseur de la clé de l'utilisateur, vérifié contre le `GET /models` de ce fournisseur
 * avec SA clé. La clé n'entre jamais dans une clé de cache ni dans un journal : le cache est indexé par l'empreinte
 * SHA-256 (fournisseur + clé), conservée 1 h en mémoire.
 */
import { createHash } from 'node:crypto';

import type { Fournisseur } from './branchements';
import { FOURNISSEURS } from './branchements';
import { masquer } from './coffre';
import { MODELE_VERIDIAN } from './fournisseur';

/**
 * Identifiants génériques que le CRM peut afficher. Chacun est résolu, par fournisseur, vers le meilleur identifiant
 * correspondant du `/models` du fournisseur de la clé (version la plus haute, sans suffixe de date ni variante
 * mini/nano/audio/image). Un alias sans correspondance chez le fournisseur de la clé est refusé (409).
 */
export const ALIAS_MODELES: Record<string, { motif: RegExp; exclut?: RegExp; doc: string }> = {
  'claude-opus': { motif: /claude.*opus/i, doc: 'le plus récent Claude Opus (Anthropic, OpenRouter)' },
  'claude-sonnet': { motif: /claude.*sonnet/i, doc: 'le plus récent Claude Sonnet (Anthropic, OpenRouter)' },
  'claude-haiku': { motif: /claude.*haiku/i, doc: 'le plus récent Claude Haiku (Anthropic, OpenRouter)' },
  gpt: { motif: /(^|\/)gpt-\d/i, exclut: /mini|nano|audio|realtime|image|transcribe|tts|instruct|codex|search|chat-latest|embedding/i, doc: 'le plus récent GPT (OpenAI, OpenRouter)' },
  'mistral-large': { motif: /mistral-large/i, doc: 'le plus récent Mistral Large (Mistral, OpenRouter)' },
};

const TTL_MS = 60 * 60 * 1000;
const cache = new Map<string, { fin: number; ids: string[] }>();
export const viderCacheModeles = () => cache.clear();

export const empreinteCache = (fournisseur: Fournisseur, cle: string) => createHash('sha256').update(`ia-modeles:${fournisseur}:${cle}`).digest('hex');

const POINTS: Record<Fournisseur, (cle: string) => { url: string; headers: Record<string, string> }> = {
  anthropic: (cle) => ({ url: 'https://api.anthropic.com/v1/models?limit=1000', headers: { 'x-api-key': cle, 'anthropic-version': '2023-06-01' } }),
  openai: (cle) => ({ url: 'https://api.openai.com/v1/models', headers: { Authorization: `Bearer ${cle}` } }),
  mistral: (cle) => ({ url: 'https://api.mistral.ai/v1/models', headers: { Authorization: `Bearer ${cle}` } }),
  openrouter: (cle) => ({ url: 'https://openrouter.ai/api/v1/models', headers: { Authorization: `Bearer ${cle}` } }),
};

/** Les identifiants de modèles du fournisseur pour cette clé, ou null (injoignable, refus, réponse illisible). */
export async function modelesDuFournisseur(fournisseur: Fournisseur, cle: string, fetchImpl: typeof fetch = fetch, maintenant = Date.now()): Promise<string[] | null> {
  const k = empreinteCache(fournisseur, cle);
  const c = cache.get(k);
  if (c && c.fin > maintenant) return c.ids;
  const { url, headers } = POINTS[fournisseur](cle);
  const r = await fetchImpl(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(8_000) }).catch((e: unknown) => {
    console.error('[ia][modeles] liste injoignable', fournisseur, masquer(e instanceof Error ? e.message : String(e), [cle]));
    return null;
  });
  if (!r || !r.ok) {
    if (r) console.error('[ia][modeles] liste refusée', JSON.stringify({ fournisseur, statut: r.status }));
    return null;
  }
  const j = (await r.json().catch(() => null)) as { data?: { id?: unknown }[] } | null;
  const ids = (j?.data ?? []).map((m) => m.id).filter((x): x is string => typeof x === 'string' && x.length > 0);
  if (ids.length === 0) return null;
  cache.set(k, { fin: maintenant + TTL_MS, ids });
  return ids;
}

const nombres = (id: string) => (id.replace(/\d{8}/g, '').match(/\d+/g) ?? []).map(Number);

function comparerVersions(a: string, b: string): number {
  const na = nombres(a);
  const nb = nombres(b);
  for (let i = 0; i < Math.max(na.length, nb.length); i++) {
    const d = (nb[i] ?? -1) - (na[i] ?? -1);
    if (d !== 0) return d;
  }
  // À version égale : sans suffixe de date ni « preview » d'abord, puis le plus court.
  const bruit = (x: string) => (/\d{8}|preview|-\d{4}-\d{2}-\d{2}/.test(x) ? 1 : 0);
  return bruit(a) - bruit(b) || a.length - b.length || a.localeCompare(b);
}

/** Le meilleur identifiant du fournisseur pour un alias, ou null. */
export function resoudreAlias(alias: string, ids: string[]): string | null {
  const a = ALIAS_MODELES[alias];
  if (!a) return null;
  const c = ids.filter((id) => a.motif.test(id) && !(a.exclut && a.exclut.test(id)));
  return c.sort(comparerVersions)[0] ?? null;
}

export type Resolution = { modele: string } | { refus: 'modele_hors_branchement' | 'modeles_indisponibles'; message: string };

/**
 * Le modèle à relayer. Absent ou `veridian-auto` : celui choisi au branchement. Sinon vérifié chez le fournisseur de la clé
 * (identifiant exact, ou alias générique résolu).
 */
export async function resoudreModele(
  demande: unknown,
  b: { fournisseur: Fournisseur; modele: string; cle: string },
  fetchImpl: typeof fetch = fetch,
): Promise<Resolution> {
  if (typeof demande !== 'string' || demande.trim() === '' || demande === MODELE_VERIDIAN) return { modele: b.modele };
  const m = demande.trim();
  if (m === b.modele) return { modele: m };
  const nom = FOURNISSEURS[b.fournisseur].nom;
  const ids = await modelesDuFournisseur(b.fournisseur, b.cle, fetchImpl);
  if (!ids) return { refus: 'modeles_indisponibles', message: `Impossible de vérifier ce modèle chez ${nom} pour le moment. Réessayez, ou choisissez « ${MODELE_VERIDIAN} ».` };
  if (ids.includes(m)) return { modele: m };
  const r = resoudreAlias(m, ids);
  if (r) return { modele: r };
  return { refus: 'modele_hors_branchement', message: `Votre IA branchée est ${nom}, ce modèle n'y est pas (${m.slice(0, 80)}). Choisissez un modèle de ${nom} ou « ${MODELE_VERIDIAN} ».` };
}

/**
 * Le moteur abonnement (atelier) ne sert que Claude : il accepte `veridian-auto` (ou rien), les alias claude-* et un identifiant
 * Claude exact ; tout autre modèle (gpt, mistral…) est refusé, jamais servi par Claude en silence (CRM, 29/11 : « gpt » répondait
 * avec Claude, l'utilisateur croyait parler à GPT).
 */
export function modeleAccepteParAbonnement(demande: unknown): boolean {
  if (demande === undefined || demande === null || demande === '' || demande === MODELE_VERIDIAN) return true;
  if (typeof demande !== 'string') return false;
  const m = demande.trim().toLowerCase();
  return m === 'claude-opus' || m === 'claude-sonnet' || m === 'claude-haiku' || /^claude[-.][a-z0-9.-]+$/.test(m);
}

