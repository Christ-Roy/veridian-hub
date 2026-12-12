/**
 * Refus d'un appel signé par une app (CONTRAT-HUB §6.1) : jamais muet (parente, 11/12 : Prospection signait mal sa découverte,
 * chaque appel prenait 401 et la liste restait vide sans bruit, depuis des semaines ; le journal d'accès ne dit pas l'app).
 *
 * - Chaque refus laisse une ligne `[signe][refus]` : app déclarée, vérificateur, raison, statut. Ni adresse, ni signature, ni corps.
 * - Une série (SEUIL refus pour une même app dans une tranche de 15 min) émet UNE alerte `signature.refus_en_serie`
 *   (lib/notifications/alerte.ts → Loki → Grafana). Le compteur est celui de la base, partagé entre les instances ; la tranche
 *   est dans la clé, donc le compte est exact et l'alerte part une fois par app et par tranche.
 * Ne lève jamais et ne retarde pas la réponse : le compte part en tâche détachée.
 */
import { compterFenetre } from '@/lib/auth/compteurs';
import { emettreAlerte } from '@/lib/notifications/alerte';

export const LIMITEUR_REFUS_SIGNE = 'signe-refus';
export const TRANCHE_REFUS_MS = 15 * 60_000;
/** Au-dessus des épreuves de refus des batteries (une à onze par jour, mesuré sur 7 jours le 11/12), en dessous d'une app cassée. */
export const SEUIL_REFUS = 10;

/** L'app telle que déclarée par l'en-tête : non fiable, donc bornée à un nom court. */
export function nomApp(brut: string | null | undefined): string {
  const s = String(brut ?? '').toLowerCase().slice(0, 24);
  return /^[a-z][a-z0-9-]*$/.test(s) ? s : 'inconnue';
}

export function signalerRefusSigne(
  app: string | null | undefined,
  verificateur: string,
  raison: string,
  statut: number,
  now: number = Date.now(),
): Promise<boolean> {
  const a = nomApp(app);
  console.warn(JSON.stringify({ tag: '[signe][refus]', app: a, verificateur, raison: String(raison).slice(0, 60), statut }));
  return (async () => {
    try {
      const tranche = Math.floor(now / TRANCHE_REFUS_MS);
      const { compte } = await compterFenetre(LIMITEUR_REFUS_SIGNE, `${a}:${tranche}`, TRANCHE_REFUS_MS, now);
      if (Math.round(compte) !== SEUIL_REFUS) return false;
      emettreAlerte({
        gravite: 'erreur',
        evenement: 'signature.refus_en_serie',
        message: `Le Hub a refusé ${SEUIL_REFUS} appels signés d'une même app en 15 minutes : sa signature ou son secret ne correspond plus.`,
        detail: { app: a, verificateur, raison: String(raison).slice(0, 60), statut, seuil: SEUIL_REFUS },
        dedup: `signature.refus_en_serie:${a}:${tranche}`,
      });
      return true;
    } catch (err) {
      console.error('[signe][refus] compteur indisponible', err instanceof Error ? err.message : err);
      return false;
    }
  })();
}
