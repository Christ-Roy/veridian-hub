/**
 * Atelier injoignable : journal `[ia][atelier] injoignable` à chaque échec, alerte `critique` (Grafana, règle
 * vrd-hub-alerte-critique) au plus une fois par tenant et par tranche de 15 minutes. Le compteur est celui de la base
 * (lib/auth/compteurs.ts, partagé entre les instances du Hub) : aucune mémoire de processus. La tranche fait partie de la
 * clé, donc le compte de la tranche est exact (pas d'estimation glissante qui avalerait la première alerte suivante).
 * Charge : tenant et cause courte, jamais de contenu ni d'adresse.
 */
import { compterFenetre } from '@/lib/auth/compteurs';
import { emettreAlerte } from '@/lib/notifications/alerte';

export const LIMITEUR_ALERTE_ATELIER = 'ia-atelier-alerte';
export const TRANCHE_ALERTE_MS = 15 * 60_000;

export async function signalerAtelierInjoignable(tenantId: string, cause: string, now: number = Date.now()): Promise<boolean> {
  console.error('[ia][atelier] injoignable', JSON.stringify({ tenant: tenantId, cause }));
  let premiere = true; // base muette : on préfère une alerte de trop à une panne silencieuse
  try {
    const tranche = Math.floor(now / TRANCHE_ALERTE_MS);
    premiere = (await compterFenetre(LIMITEUR_ALERTE_ATELIER, `${tenantId}:${tranche}`, TRANCHE_ALERTE_MS, now)).compte <= 1;
  } catch (err) {
    console.error('[ia][atelier] compteur d\'alerte indisponible', err instanceof Error ? err.message : err);
  }
  if (!premiere) return false;
  emettreAlerte({
    gravite: 'critique',
    evenement: 'ia.atelier_injoignable',
    message: "L'atelier d'IA (abonnement) est injoignable pour un espace.",
    impact: 'client',
    detail: { tenant: tenantId, cause },
    dedup: `ia.atelier_injoignable:${tenantId}`,
  });
  return true;
}
