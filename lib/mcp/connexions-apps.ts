/**
 * Lecture, par une app, des assistants IA reliés à un compte (Atlas affiche « Claude connecté » avant
 * même le premier appel d'outil). Signée comme les autres échanges Hub ↔ app (§6.1) : HMAC sur
 * `${timestamp}.` (requête GET, corps vide), avec le secret Hub de l'app. Lecture seule.
 */

import { resolveAppConfig } from '@/lib/auth/bounce-apps';
import { secretsEntrantsApp, signatureHexValide } from '@/lib/hmac/secrets-entrants';

const DERIVE_MS = 5 * 60_000;
const APPS = ['prospection', 'notifuse', 'analytics', 'crm', 'academy'] as const;

/** L'app qui a signé, ou null (signature fausse, horodatage hors fenêtre, en-têtes absents). */
export function appSignataire(
  headers: Headers,
  env: NodeJS.ProcessEnv = process.env,
  maintenant: number = Date.now(),
): string | null {
  const ts = headers.get('x-veridian-timestamp') ?? '';
  const sig = (headers.get('x-veridian-hub-signature') ?? '').toLowerCase();
  if (!/^\d{10,16}$/.test(ts) || !/^[0-9a-f]{64}$/.test(sig)) return null;
  const tsMs = ts.length <= 10 ? Number(ts) * 1000 : Number(ts);
  if (Math.abs(maintenant - tsMs) > DERIVE_MS) return null;
  for (const app of APPS) {
    // App configurée (URL et secret), puis tous ses secrets d'entrée : courant, second, ancien nom (renouvellement sans coupure).
    if (!resolveAppConfig(app, env)) continue;
    if (signatureHexValide(sig, `${ts}.`, secretsEntrantsApp(app, env))) return app;
  }
  return null;
}
