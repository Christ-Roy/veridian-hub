/**
 * Secrets acceptés pour VÉRIFIER un appel signé par une app (CONTRAT-HUB §6.1), seule source pour tous les vérificateurs
 * d'entrée : discovery, billing-state, send-as-user, appels aux fournisseurs, délégation, connexions MCP.
 *
 * Renouvellement sans coupure (VER-251, 11/12) : pendant la bascule, le Hub accepte en ENTRÉE
 *   1. le secret courant `<APP>_HUB_API_SECRET` (le seul qui signe les appels sortants),
 *   2. un second `<APP>_HUB_API_SECRET_SECOND`, s'il fait au moins 32 caractères,
 *   3. l'ancien nom d'une app qui en a un (Prospection : `PROSPECTION_TENANT_API_SECRET`).
 * Avant le 11/12, seule la délégation lisait l'ancien nom : les autres vérificateurs répondaient 503 à Prospection, dont
 * le secret ne vivait que sous l'ancien nom.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const SECOND_MIN = 32;

/** Ancien nom d'un secret, encore lu tant qu'il est posé. */
export const ANCIENS_NOMS: Readonly<Record<string, string>> = {
  PROSPECTION_HUB_API_SECRET: 'PROSPECTION_TENANT_API_SECRET',
};

/** Les secrets acceptés en entrée pour la variable `nom` (ex. `PROSPECTION_HUB_API_SECRET`), sans doublon ni vide. */
export function secretsEntrants(nom: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const courant = env[nom];
  const second = env[`${nom}_SECOND`];
  const ancien = ANCIENS_NOMS[nom] ? env[ANCIENS_NOMS[nom]] : undefined;
  const l = [courant, second && second.trim().length >= SECOND_MIN ? second : undefined, ancien];
  return Array.from(new Set(l.filter((s): s is string => Boolean(s && s.trim()))));
}

/** Les secrets acceptés en entrée pour une app (`prospection` → `PROSPECTION_HUB_API_SECRET` et ses variantes). */
export function secretsEntrantsApp(app: string, env: NodeJS.ProcessEnv = process.env): string[] {
  return secretsEntrants(`${app.toUpperCase()}_HUB_API_SECRET`, env);
}

/**
 * Vrai si `recuHex` est le HMAC-SHA256 de `message` par l'un des secrets. Tous sont comparés, sans sortir au premier :
 * le temps de réponse ne dit pas lequel a validé.
 */
export function signatureHexValide(recuHex: string, message: string, secrets: readonly string[]): boolean {
  if (!/^[0-9a-fA-F]{64}$/.test(recuHex)) return false;
  const recu = Buffer.from(recuHex, 'hex');
  let ok = false;
  for (const s of secrets) {
    const attendu = createHmac('sha256', s).update(message).digest();
    if (timingSafeEqual(attendu, recu)) ok = true;
  }
  return ok;
}
