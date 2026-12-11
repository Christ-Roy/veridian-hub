/**
 * Table `coffre_secrets` (VER-284) : le coffre clients posé par l'écran avant la séparation, chiffré par le Hub (format v2).
 * Vider = supprimer la ligne, une fois la valeur relue identique au Worker.
 */
import { ouvrir } from '@/lib/coffre/chiffre';
import { effacerAncienCoffre, lireAncienCoffre } from '@/lib/coffre/magasin-prisma';
import { prisma } from '@/lib/prisma';

import type { TableMigration } from './moteur';

type Ligne = { id: string; tenantId: string; nom: string; genre: string; app: string | null; scelle: string };

export const coffreSecrets: TableMigration<Ligne> = {
  table: 'coffre_secrets',
  lignes: () => lireAncienCoffre(prisma) as Promise<Ligne[]>,
  id: (l) => l.id,
  organisation: (l) => l.tenantId,
  nom: (l) => l.nom,
  genre: (l) => l.genre,
  app: (l) => l.app,
  valeurLegacy: (l) => ouvrir(l.scelle, `veridian-hub/coffre/${l.genre}/v2`, 'v2', process.env),
  vider: (l) => effacerAncienCoffre(prisma, l.id),
};
