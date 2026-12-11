/**
 * Table `fournisseur_connexions` (VER-284) : le refresh token et le jeton d'accès en cache de chaque connexion d'un espace chez Microsoft,
 * Google ou Infomaniak, des colonnes `refresh_chiffre` et `acces_chiffre` vers le coffre de l'espace. Le Worker garde un seul secret
 * (`{acces, refresh}`, version `m0`) ; les deux colonnes ne portent plus qu'une MARQUE `coffre:m0`, que les lectures suivent.
 */
import { prisma } from '@/lib/prisma';
import { dechiffrer } from '@/lib/ia/coffre';
import { emplacementConnexion, type JetonsConnexion } from '@/lib/fournisseurs/connexion';
import { estMarque, marque, nomVersion, VERSION_MIGREE } from '@/lib/coffre/versions';

import type { TableMigration } from './moteur';

type Ligne = { id: string; tenantId: string; fournisseur: string; refreshChiffre: string; accesChiffre: string | null };

export const fournisseurConnexions: TableMigration<Ligne> = {
  table: 'fournisseur_connexions',
  async lignes() {
    const toutes = await prisma.fournisseurConnexion.findMany({ select: { id: true, tenantId: true, fournisseur: true, refreshChiffre: true, accesChiffre: true } });
    // Déjà une marque : migrée. Aucune colonne : rien à porter.
    return toutes.filter((l) => !estMarque(l.refreshChiffre) && !estMarque(l.accesChiffre) && (l.refreshChiffre !== '' || !!l.accesChiffre));
  },
  id: (l) => l.id,
  organisation: (l) => l.tenantId,
  nom: (l) => nomVersion(emplacementConnexion(l.tenantId, l.fournisseur), VERSION_MIGREE),
  genre: (l) => emplacementConnexion(l.tenantId, l.fournisseur).genre,
  app: () => null,
  valeurLegacy: (l) => {
    const j: JetonsConnexion = { acces: l.accesChiffre ? dechiffrer(l.accesChiffre) : null, refresh: l.refreshChiffre ? dechiffrer(l.refreshChiffre) : '' };
    return JSON.stringify(j);
  },
  async vider(l) {
    // Même arbitre que le code : si un renouvellement est passé entre la lecture et ici, la colonne a changé et rien n'est touché.
    await prisma.fournisseurConnexion.updateMany({
      where: { id: l.id, refreshChiffre: l.refreshChiffre },
      data: { accesChiffre: marque(VERSION_MIGREE), refreshChiffre: l.refreshChiffre ? marque(VERSION_MIGREE) : '' },
    });
  },
};
