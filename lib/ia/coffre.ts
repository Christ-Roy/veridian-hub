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

import { CoffreIndisponible, masquer, ouvrir, ouvrirAvec, sceller, scellerAvec, finDeCle } from '@/lib/coffre/chiffre';

export { CoffreIndisponible, finDeCle, masquer };

/**
 * Scellés des flux (cookies de fédération, connecteurs, fournisseurs, première entrée) : le préfixe dit quelle clé a scellé,
 * ainsi `dechiffrer` n'essaie jamais une clé au hasard.
 * - `f1` : `FLUX_COOKIE_KEY`, la clé dédiée. Toujours utilisée pour sceller dès qu'elle est posée.
 * - `v1` : `VAULT_ENC_KEY`, l'ancienne clé. Lue seulement tant qu'elle est posée (double lecture pendant la bascule).
 * Sans `FLUX_COOKIE_KEY`, le scellé reste `v1` comme avant. Journal `[cookie-flux][ancienne-cle]` à chaque ouverture `v1`.
 * Les lignes en base (`lib/coffre/*`, Worker) ne passent pas par cette façade.
 */
const VERSION = 'v1';
const CONTEXTE = 'veridian-hub/mon-ia/cles/v1';
const VERSION_FLUX = 'f1';
const CONTEXTE_FLUX = 'veridian-hub/flux-cookies/f1';

/** La clé dédiée des flux, si elle est posée. Posée mais trop courte : refus net, jamais un repli sur l'ancienne. */
function fluxPosee(env: NodeJS.ProcessEnv): string | undefined {
  const v = env.FLUX_COOKIE_KEY?.trim();
  if (v === undefined || v === '') return undefined;
  if (v.length < 32) throw new CoffreIndisponible('coffre_indisponible : FLUX_COOKIE_KEY trop courte');
  return v;
}

export function chiffrer(clair: string, env: NodeJS.ProcessEnv = process.env): string {
  const flux = fluxPosee(env);
  if (flux) return scellerAvec(flux, clair, CONTEXTE_FLUX, VERSION_FLUX);
  return sceller(clair, CONTEXTE, VERSION, env);
}

export function dechiffrer(scelle: string, env: NodeJS.ProcessEnv = process.env): string {
  const version = scelle.split('.', 1)[0];
  if (version === VERSION_FLUX) {
    const flux = fluxPosee(env);
    if (!flux) throw new CoffreIndisponible('coffre_indisponible : FLUX_COOKIE_KEY absente, scellé de flux refusé');
    return ouvrirAvec(flux, scelle, CONTEXTE_FLUX, VERSION_FLUX);
  }
  if (version === VERSION) {
    const clair = ouvrir(scelle, CONTEXTE, VERSION, env);
    console.warn('[cookie-flux][ancienne-cle]');
    return clair;
  }
  throw new Error('coffre : format inconnu');
}

/** Pour reconnaître une clé (doublon, révocation) sans la garder en clair. Empreinte historique, non keyed : ne pas changer (lignes existantes). */
export function empreinteCle(clair: string): string {
  return createHash('sha256').update(`${CONTEXTE}:${clair}`).digest('hex');
}
