/**
 * Table `ia_branchements` (VER-284) : la clé d'IA de chaque branchement, de l'ancienne colonne `cle_scellee` (VAULT_ENC_KEY)
 * vers le coffre, sous l'organisation réservée `plateforme` (un branchement appartient à une personne, pas à un espace).
 * L'empreinte et la fin de clé restent en base. Les branchements d'abonnement (colonne vide) ne sont pas concernés.
 */
import { prisma } from '@/lib/prisma';
import { GENRE_CLE_IA, nomCleIa, ORGANISATION_CLE_IA } from '@/lib/ia/branchements';
import { dechiffrer } from '@/lib/ia/coffre';

import type { TableMigration } from './moteur';

type Ligne = { id: string; hubUserId: string; fournisseur: string; cleScellee: string };

export const iaBranchements: TableMigration<Ligne> = {
  table: 'ia_branchements',
  async lignes() {
    return prisma.iaBranchement.findMany({
      where: { moteur: 'cle-api', NOT: { cleScellee: '' } },
      select: { id: true, hubUserId: true, fournisseur: true, cleScellee: true },
    });
  },
  id: (l) => l.id,
  organisation: () => ORGANISATION_CLE_IA,
  nom: (l) => nomCleIa(l.hubUserId, l.fournisseur),
  genre: () => GENRE_CLE_IA,
  app: () => null,
  valeurLegacy: (l) => dechiffrer(l.cleScellee, process.env),
  async vider(l) {
    await prisma.iaBranchement.update({ where: { id: l.id }, data: { cleScellee: '' } });
  },
};
