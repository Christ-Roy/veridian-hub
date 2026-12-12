/**
 * Moteur de migration d'une table vers le coffre des secrets (VER-284, gabarit). Pour chaque ligne :
 *   1. déchiffrer l'ancienne colonne (lève = échec, compté, rien d'écrit) ;
 *   2. en dry-run, s'arrêter là ;
 *   3. écrire au Worker si le secret n'y est pas ;
 *   4. RELIRE au Worker, et ne vider la colonne que si la relecture est identique.
 * Idempotent : une seconde passe ne réécrit pas ce qui est juste, et ne vide que ce qui reste à vider.
 * Aucune valeur n'est journalisée : le rapport ne porte que des comptes et des identifiants de ligne.
 */
import type { SecretsHub } from '@/lib/coffre/secrets';

export interface TableMigration<L> {
  table: string;
  /** Les lignes qui ont encore une colonne chiffrée à migrer. */
  lignes(): Promise<L[]>;
  id(l: L): string;
  organisation(l: L): string;
  nom(l: L): string;
  genre(l: L): string;
  app(l: L): string | null;
  /** La valeur de l'ancienne colonne. Lève si elle est illisible. */
  valeurLegacy(l: L): string;
  /** Vide la colonne chiffrée (ou supprime la ligne legacy). N'est appelé qu'après une relecture identique. */
  vider(l: L): Promise<void>;
}

export interface RapportTable {
  table: string;
  dryRun: boolean;
  lues: number;
  ecrites: number;
  verifiees: number;
  videes: number;
  echecs: Array<{ id: string; raison: 'dechiffrement' | 'relecture' | 'divergent' }>;
}

export async function migrerTable<L>(t: TableMigration<L>, secrets: SecretsHub, o: { dryRun: boolean }): Promise<RapportTable> {
  const r: RapportTable = { table: t.table, dryRun: o.dryRun, lues: 0, ecrites: 0, verifiees: 0, videes: 0, echecs: [] };
  for (const l of await t.lignes()) {
    r.lues += 1;
    let valeur: string;
    try {
      valeur = t.valeurLegacy(l);
    } catch {
      r.echecs.push({ id: t.id(l), raison: 'dechiffrement' });
      continue;
    }
    if (o.dryRun) continue;
    const org = t.organisation(l);
    const nom = t.nom(l);
    if ((await secrets.lire(org, nom)) === null) {
      await secrets.ecrire(org, nom, t.genre(l), valeur, t.app(l));
      r.ecrites += 1;
    }
    // La seule preuve qui autorise à vider : la valeur relue au Worker est exactement celle de l'ancienne colonne.
    const relue = await secrets.lire(org, nom);
    if (relue !== valeur) {
      r.echecs.push({ id: t.id(l), raison: relue === null ? 'relecture' : 'divergent' });
      continue;
    }
    r.verifiees += 1;
    await t.vider(l);
    r.videes += 1;
  }
  return r;
}
