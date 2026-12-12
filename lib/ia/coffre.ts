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

import { CoffreIndisponible, masquer, ouvrirAvec, scellerAvec, finDeCle } from '@/lib/coffre/chiffre';

export { CoffreIndisponible, finDeCle, masquer };

/**
 * Scellés des flux (cookies de fédération, connecteurs, fournisseurs, première entrée), tous sous `FLUX_COOKIE_KEY`
 * (préfixe `f1`). L'ancienne clé du coffre est retirée (12/12) : un ancien scellé `v1` est refusé sans être lu, il expire de
 * lui-même (cookie de 900 s au plus). Les lignes en base (`lib/coffre/*`, Worker) ne passent pas par cette façade.
 */
const CONTEXTE = 'veridian-hub/mon-ia/cles/v1';
const VERSION_FLUX = 'f1';
const CONTEXTE_FLUX = 'veridian-hub/flux-cookies/f1';

/** La clé dédiée des flux, ou refus net : absente ou trop courte, aucun repli. */
function fluxCle(env: NodeJS.ProcessEnv): string {
  const v = env.FLUX_COOKIE_KEY?.trim();
  if (!v || v.length < 32) throw new CoffreIndisponible('coffre_indisponible : FLUX_COOKIE_KEY absente ou trop courte');
  return v;
}

export function chiffrer(clair: string, env: NodeJS.ProcessEnv = process.env): string {
  return scellerAvec(fluxCle(env), clair, CONTEXTE_FLUX, VERSION_FLUX);
}

export function dechiffrer(scelle: string, env: NodeJS.ProcessEnv = process.env): string {
  const version = scelle.split('.', 1)[0];
  if (version === 'v1') throw new Error('coffre : scellé v1 refusé');
  if (version !== VERSION_FLUX) throw new Error('coffre : format inconnu');
  return ouvrirAvec(fluxCle(env), scelle, CONTEXTE_FLUX, VERSION_FLUX);
}

/** Pour reconnaître une clé (doublon, révocation) sans la garder en clair. Empreinte historique, non keyed : ne pas changer (lignes existantes). */
export function empreinteCle(clair: string): string {
  return createHash('sha256').update(`${CONTEXTE}:${clair}`).digest('hex');
}
