/**
 * Signature du contrat interne entre la tâche `hub-oidc` et le Next du Hub (docs/OIDC-FOURNISSEUR.md, « Interface », figé).
 * `x-oidc-interne-ts` = instant en millisecondes, `x-oidc-interne-sig` = hex HMAC-SHA256(K, `${ts}.${corps}`), K = HKDF(AUTH_SECRET,
 * « veridian-oidc-interne »). Fenêtre ±60 s. Les routes `/api/oidc/interne/*` sont joignables de l'extérieur : seule la signature les ferme.
 * Tout ce qui n'est pas une signature valide est un refus, sans dire pourquoi à l'appelant.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

import { deriverCle, INFO_INTERNE } from './cles';

export const ENTETE_TS = 'x-oidc-interne-ts';
export const ENTETE_SIG = 'x-oidc-interne-sig';
export const FENETRE_MS = 60_000;

function calculer(ts: string, corps: string, env?: NodeJS.ProcessEnv): string {
  return createHmac('sha256', deriverCle(INFO_INTERNE, env)).update(`${ts}.${corps}`, 'utf8').digest('hex');
}

/** Les deux en-têtes d'un appel signé. */
export function signer(corps: string, now = Date.now(), env?: NodeJS.ProcessEnv): Record<string, string> {
  const ts = String(Math.trunc(now));
  return { [ENTETE_TS]: ts, [ENTETE_SIG]: calculer(ts, corps, env) };
}

export type RaisonRefus = 'absente' | 'horodatage' | 'hors_fenetre' | 'signature' | 'cle';

/** `null` : signature valide. Sinon la raison, pour le journal seulement (jamais rendue à l'appelant). */
export function verifier(entetes: Headers, corps: string, now = Date.now(), env?: NodeJS.ProcessEnv): RaisonRefus | null {
  const ts = entetes.get(ENTETE_TS);
  const sig = entetes.get(ENTETE_SIG);
  if (!ts || !sig) return 'absente';
  if (!/^\d{1,16}$/.test(ts)) return 'horodatage';
  if (Math.abs(now - Number(ts)) > FENETRE_MS) return 'hors_fenetre';
  let attendue: string;
  try {
    attendue = calculer(ts, corps, env);
  } catch {
    return 'cle';
  }
  const a = Buffer.from(sig.toLowerCase(), 'utf8');
  const b = Buffer.from(attendue, 'utf8');
  if (a.length !== b.length) {
    timingSafeEqual(b, b);
    return 'signature';
  }
  return timingSafeEqual(a, b) ? null : 'signature';
}
