/**
 * Lecture en double pendant la bascule (VER-284, patron de portage). Le Worker d'abord ; si le secret n'y est pas, l'ancienne
 * colonne chiffrée, avec une ligne `[coffre][legacy]` à CHAQUE repli. Quand ces lignes tombent à zéro pendant 24 h,
 * la colonne n'est plus lue et son retrait peut être committé.
 */
import { ErreurJeton } from './jeton-coffre';
import { ErreurCoffre } from './service';

/** Le Worker n'est pas joignable ou pas encore câblé (COFFRE_WORKER_URL absente) : seul cas où l'on retombe sur la colonne. */
export const coffreIndisponible = (e: unknown): boolean =>
  (e instanceof ErreurCoffre && e.raison === 'coffre_indisponible') ||
  // Le Hub n'a pas (encore) de clé pour signer son jeton : le Worker n'est pas joignable pour lui non plus.
  (e instanceof ErreurJeton && e.raison === 'cle_absente');

export async function lireAvecRepli(o: {
  table: string;
  worker: () => Promise<string | null>;
  legacy: () => string | null;
  journal?: (ligne: string) => void;
}): Promise<string | null> {
  // Worker absent ou injoignable : la colonne sert, comme pour un secret pas encore migré. Toute autre erreur (refus,
  // portée) remonte : un repli la masquerait.
  let v: string | null;
  try {
    v = await o.worker();
  } catch (e) {
    if (!coffreIndisponible(e)) throw e;
    v = null;
  }
  if (v !== null) return v;
  const l = o.legacy();
  if (l !== null) {
    const ligne = JSON.stringify({ tag: '[coffre][legacy]', table: o.table, msg: 'repli sur la colonne chiffrée' });
    (o.journal ?? ((x: string) => console.warn(x)))(ligne);
  }
  return l;
}
