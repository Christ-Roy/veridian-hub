/**
 * Alerte de volume anormal reçue du Worker coffre-clients (VER-284). Le Worker signe `${horodatage}.${corps}` en HMAC-SHA256
 * avec le secret partagé ; le Hub vérifie la signature, la fraîcheur (5 min) et la forme, puis émet la ligne `flux=alerte`
 * (lib/notifications/alerte.ts). Aucune valeur ni adresse n'entre dans l'alerte : identifiants et compteurs seulement.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

import { emettreAlerte } from '@/lib/notifications/alerte';

export const EVENEMENT_ALERTE_COFFRE = 'coffre.lecture_anormale';
const DERIVE_MS = 5 * 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ChargeAlerte = { org: string; heure: string; lectures: number; seuil: number };

export function signerAlerte(secret: string, horodatage: number, corps: string): string {
  return createHmac('sha256', secret).update(`${horodatage}.${corps}`).digest('hex');
}

export function verifierAlerte(a: { corps: string; horodatage: string | null; signature: string | null; secret: string; maintenant: number }):
  | { ok: true; charge: ChargeAlerte }
  | { ok: false; raison: string; statut: number } {
  if (!a.secret) return { ok: false, raison: 'secret_absent', statut: 503 };
  if (!a.horodatage || !a.signature) return { ok: false, raison: 'signature_absente', statut: 400 };
  const ts = Number(a.horodatage);
  if (!Number.isFinite(ts)) return { ok: false, raison: 'horodatage_invalide', statut: 400 };
  if (Math.abs(a.maintenant - ts) > DERIVE_MS) return { ok: false, raison: 'derive', statut: 401 };
  const attendue = Buffer.from(signerAlerte(a.secret, ts, a.corps), 'hex');
  const recue = Buffer.from(a.signature, 'hex');
  if (recue.length !== attendue.length || !timingSafeEqual(recue, attendue)) return { ok: false, raison: 'signature_invalide', statut: 401 };
  let x: Record<string, unknown>;
  try {
    x = JSON.parse(a.corps) as Record<string, unknown>;
  } catch {
    return { ok: false, raison: 'corps_invalide', statut: 400 };
  }
  if (x.evenement !== EVENEMENT_ALERTE_COFFRE || typeof x.org !== 'string' || !UUID.test(x.org) || typeof x.heure !== 'string') {
    return { ok: false, raison: 'corps_invalide', statut: 400 };
  }
  if (!Number.isInteger(x.lectures) || !Number.isInteger(x.seuil)) return { ok: false, raison: 'corps_invalide', statut: 400 };
  return { ok: true, charge: { org: x.org, heure: x.heure, lectures: x.lectures as number, seuil: x.seuil as number } };
}

/** Émet la ligne d'alerte. Gravité `erreur` : un volume anormal se regarde vite, il ne se traite pas en pleine nuit sans lecture. */
export function emettreAlerteCoffre(c: ChargeAlerte): void {
  emettreAlerte({
    gravite: 'erreur',
    evenement: EVENEMENT_ALERTE_COFFRE,
    impact: 'client',
    message: 'Lectures de secrets clients au-dessus du seuil pour une organisation',
    detail: { tenant: c.org, heure: c.heure, lectures: c.lectures, seuil: c.seuil },
    dedup: `coffre-${c.org}-${c.heure}`,
  });
}
