/**
 * Lecture en double pendant la bascule (VER-284, patron de portage). Le Worker d'abord ; si le secret n'y est pas, l'ancienne
 * colonne chiffrée, avec une ligne `[coffre][legacy]` à CHAQUE repli. Quand ces lignes tombent à zéro pendant 24 h,
 * la colonne n'est plus lue et son retrait peut être committé.
 */
export async function lireAvecRepli(o: {
  table: string;
  worker: () => Promise<string | null>;
  legacy: () => string | null;
  journal?: (ligne: string) => void;
}): Promise<string | null> {
  const v = await o.worker();
  if (v !== null) return v;
  const l = o.legacy();
  if (l !== null) {
    const ligne = JSON.stringify({ tag: '[coffre][legacy]', table: o.table, msg: 'repli sur la colonne chiffrée' });
    (o.journal ?? ((x: string) => console.warn(x)))(ligne);
  }
  return l;
}
