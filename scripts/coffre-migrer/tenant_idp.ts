/**
 * Table `tenant_idp` (VER-284) : le secret client OIDC de chaque fournisseur d'organisation, de l'ancienne colonne
 * `secret_chiffre` (VAULT_ENC_KEY) vers le coffre de l'organisation. SAML n'a aucun secret (chiffré, mais vide) : ignoré.
 */
import { prisma } from '@/lib/prisma';
import { GENRE_IDP, nomSecretIdp } from '@/lib/federation/idp';
import { dechiffrer } from '@/lib/ia/coffre';

import type { TableMigration } from './moteur';

type Ligne = { id: string; tenantId: string; secretChiffre: string };

export const tenantIdp: TableMigration<Ligne> = {
  table: 'tenant_idp',
  async lignes() {
    return prisma.tenantIdp.findMany({
      where: { NOT: { secretChiffre: '' }, protocole: { not: 'saml' } },
      select: { id: true, tenantId: true, secretChiffre: true },
    });
  },
  id: (l) => l.id,
  organisation: (l) => l.tenantId,
  nom: (l) => nomSecretIdp(l.tenantId),
  genre: () => GENRE_IDP,
  app: () => null,
  valeurLegacy: (l) => dechiffrer(l.secretChiffre, process.env),
  async vider(l) {
    await prisma.tenantIdp.update({ where: { id: l.id }, data: { secretChiffre: '' } });
  },
};
