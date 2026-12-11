/**
 * Vérification d'un appel serveur à serveur d'une app vers le Hub (consentement, jeton) : même schéma que `POST /api/mail/send-as-user`
 * (CONTRAT-HUB §6.1) : `x-veridian-app`, `x-veridian-timestamp` (ms), `x-veridian-hub-signature` = HMAC-SHA256(secret de l'app, `${timestamp}.${corps}`)
 * en hexadécimal, dérive de cinq minutes au plus. Le secret est celui de l'app (`<APP>_HUB_API_SECRET`), jamais celui d'un autre.
 */
import { secretsEntrants, signatureHexValide } from '@/lib/hmac/secrets-entrants';

import { APPS_FOURNISSEURS } from './registre';

const DERIVE_MAX_MS = 5 * 60_000;

export type AppelSigne = { ok: true; app: string; appKey: string } | { ok: false; statut: 400 | 401 | 503; raison: string };

export function verifierAppelSigne(entetes: Headers, corps: string, env: NodeJS.ProcessEnv = process.env, now = Date.now()): AppelSigne {
  const app = entetes.get('x-veridian-app') ?? '';
  const cfg = Object.hasOwn(APPS_FOURNISSEURS, app) ? APPS_FOURNISSEURS[app] : null;
  if (!cfg) return { ok: false, statut: 400, raison: 'app_inconnue' };
  const ts = entetes.get('x-veridian-timestamp') ?? '';
  const sig = entetes.get('x-veridian-hub-signature') ?? '';
  if (!ts || !sig) return { ok: false, statut: 400, raison: 'signature_absente' };
  const t = Number(ts);
  if (!Number.isFinite(t)) return { ok: false, statut: 400, raison: 'horodatage_invalide' };
  if (Math.abs(now - t) > DERIVE_MAX_MS) return { ok: false, statut: 401, raison: 'derive' };
  const secrets = secretsEntrants(cfg.secret, env);
  // Secret absent : un déploiement incomplet, pas une signature fausse.
  if (secrets.length === 0) return { ok: false, statut: 503, raison: 'secret_absent' };
  if (!signatureHexValide(sig, `${ts}.${corps}`, secrets)) return { ok: false, statut: 401, raison: 'signature_invalide' };
  return { ok: true, app, appKey: cfg.appKey };
}
