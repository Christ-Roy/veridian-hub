/**
 * Indisponibilité du coffre (VER-284). Depuis le retrait du repli (12/12), il n'y a plus de lecture de secours dans les colonnes :
 * le Worker seul. Un Worker absent ou injoignable remonte comme `coffre_indisponible` (erreur claire, jamais une écriture en
 * clair-chiffré dans pg-saas). Seul `cle_absente` (le Hub ne peut pas signer son jeton) est traité de même : le Worker est
 * injoignable pour lui aussi.
 */
import { ErreurJeton } from './jeton-coffre';
import { ErreurCoffre } from './service';

/** Le Worker n'est pas joignable ou pas câblé (COFFRE_WORKER_URL absente), ou le Hub ne peut pas signer. */
export const coffreIndisponible = (e: unknown): boolean =>
  (e instanceof ErreurCoffre && e.raison === 'coffre_indisponible') || (e instanceof ErreurJeton && e.raison === 'cle_absente');
