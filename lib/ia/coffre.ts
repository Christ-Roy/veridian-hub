/**
 * Coffre des clés d'IA (ROB-188, « Mon IA », docs/MON-IA.md). Façade sur le module commun `lib/coffre/` (VER-284).
 *
 * Les scellés existants restent en format `v1` avec le contexte historique : aucune donnée n'est migrée de force
 * (docs/COFFRE.md). Les nouveaux secrets d'organisation vont au Worker coffre-clients (`lib/coffre/secrets.ts`).
 *
 * Une clé en clair ne quitte jamais la mémoire du serveur le temps d'un appel : jamais renvoyée au navigateur,
 * jamais journalisée. `masquer` retire toute clé connue d'un texte avant qu'il parte dans un journal ou une réponse.
 */
import { createHash } from 'node:crypto';

import { CoffreIndisponible, masquer, ouvrir, sceller, finDeCle } from '@/lib/coffre/chiffre';

export { CoffreIndisponible, finDeCle, masquer };

const VERSION = 'v1';
const CONTEXTE = 'veridian-hub/mon-ia/cles/v1';

export function chiffrer(clair: string, env?: NodeJS.ProcessEnv): string {
  return sceller(clair, CONTEXTE, VERSION, env);
}

export function dechiffrer(scelle: string, env?: NodeJS.ProcessEnv): string {
  return ouvrir(scelle, CONTEXTE, VERSION, env);
}

/** Pour reconnaître une clé (doublon, révocation) sans la garder en clair. Empreinte historique, non keyed : ne pas changer (lignes existantes). */
export function empreinteCle(clair: string): string {
  return createHash('sha256').update(`${CONTEXTE}:${clair}`).digest('hex');
}
