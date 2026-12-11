/**
 * Migration de l'ancien coffre chiffré par le Hub vers le Worker `coffre-clients` (VER-284). Idempotente et vérifiée :
 * pour chaque ligne, on déchiffre au Hub, on écrit au Worker (si le nom n'y est pas), on RELIT la valeur au Worker, et
 * seulement si la relecture est identique on efface la ligne chiffrée. Une divergence n'efface rien et se compte.
 *
 * Périmètre de ce module : la table `coffre_secrets` seule. Les autres secrets chiffrés (clés d'IA, jetons de connecteurs,
 * fournisseurs d'identité, abonnements, etc.) restent servis par leurs modules, qui les lisent encore avec VAULT_ENC_KEY :
 * ils ne sont migrés que lorsque chaque module est porté au Worker (docs/COFFRE.md, inventaire).
 */
import type { CoffreClients } from './magasin';

export type LigneLegacy = { id: string; tenantId: string; nom: string; genre: string; app: string | null; scelle: string };

export type RapportMigration = {
  migrees: number;
  deja: number;
  echecs: Array<{ id: string; raison: string }>;
};

export async function migrerCoffreLegacy(o: {
  lignes: LigneLegacy[];
  /** Déchiffre un scellé legacy. Lève en cas d'échec (clé absente, scellé altéré). */
  dechiffrer: (l: LigneLegacy) => string;
  clients: CoffreClients;
  /** Jeton d'écriture et jeton de lecture pour l'organisation de la ligne, émis par le Hub. */
  jetonEcriture: (tenantId: string) => Promise<string>;
  jetonLecture: (tenantId: string) => Promise<string>;
  /** Efface la ligne chiffrée, après vérification seulement. */
  effacer: (id: string) => Promise<void>;
}): Promise<RapportMigration> {
  const rapport: RapportMigration = { migrees: 0, deja: 0, echecs: [] };
  for (const l of o.lignes) {
    let valeur: string;
    try {
      valeur = o.dechiffrer(l);
    } catch {
      rapport.echecs.push({ id: l.id, raison: 'dechiffrement' });
      continue;
    }
    const lecture = await o.jetonLecture(l.tenantId);
    const existant = (await o.clients.lister(lecture)).find((m) => m.nom === l.nom);
    if (!existant) {
      await o.clients.poser(await o.jetonEcriture(l.tenantId), { nom: l.nom, genre: l.genre, app: l.app, valeur });
    }
    // Relecture : c'est la seule preuve qui autorise l'effacement.
    const relue = await o.clients.valeur(lecture, l.nom);
    if (!relue || relue.valeur !== valeur || relue.genre !== l.genre || relue.app !== l.app) {
      rapport.echecs.push({ id: l.id, raison: existant ? 'divergent' : 'relecture' });
      continue;
    }
    await o.effacer(l.id);
    if (existant) rapport.deja += 1;
    else rapport.migrees += 1;
  }
  return rapport;
}
