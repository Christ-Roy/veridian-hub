/**
 * Table `evenement_abonnement` (VER-284) : le secret Standard Webhooks de chaque abonnement, de l'ancienne colonne
 * `secret_chiffre` (chiffrée par VAULT_ENC_KEY) vers le coffre de l'organisation. Gabarit des tables suivantes.
 */
import { prisma } from '@/lib/prisma';
import { GENRE_ABONNEMENT, nomAbonnement } from '@/lib/evenements/abonnement';
import { dechiffrer } from '@/lib/ia/coffre';

import type { TableMigration } from './moteur';

type Ligne = { id: string; tenantId: string; source: string; cleExterne: string; secretChiffre: string };

export const evenementAbonnement: TableMigration<Ligne> = {
  table: 'evenement_abonnement',
  async lignes() {
    return prisma.evenementAbonnement.findMany({
      where: { NOT: { secretChiffre: '' } },
      select: { id: true, tenantId: true, source: true, cleExterne: true, secretChiffre: true },
    });
  },
  id: (l) => l.id,
  organisation: (l) => l.tenantId,
  nom: (l) => nomAbonnement(l.source, l.cleExterne),
  genre: () => GENRE_ABONNEMENT,
  app: () => null,
  valeurLegacy: (l) => dechiffrer(l.secretChiffre, process.env),
  async vider(l) {
    await prisma.evenementAbonnement.update({ where: { id: l.id }, data: { secretChiffre: '' } });
  },
};
