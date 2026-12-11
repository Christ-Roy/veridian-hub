/**
 * Adaptateurs Prisma du coffre clients (VER-284). Seul fichier de lib/coffre/ qui parle à Prisma, avec magasin*.ts
 * (contrat : __tests__/contrat/coffre-sans-prisma.test.ts). Trois usages :
 * - espaces et rôles (le Hub garde les droits) ;
 * - lecture de l'ancien coffre chiffré par le Hub, pour la migration seulement (scripts/coffre-migrer.ts) ;
 * - les ports par défaut des routes.
 */
import type { PrismaClient } from '@prisma/client';

import { roleAuHub } from '@/lib/delegation/interrupteur';
import { prisma } from '@/lib/prisma';

import { clientCoffreCloudflare } from './magasin-cloudflare';
import type { EspacesCoffre } from './magasin';
import type { ComptesService, PortsJeton } from './jeton-coffre';
import type { Ports } from './service';

export function espacesPrisma(db: Pick<PrismaClient, 'tenant' | 'tenantMember'>): EspacesCoffre {
  return {
    async tenantVivant(tenantId) {
      const t = await db.tenant.findFirst({ where: { id: tenantId, deletedAt: null, status: { notIn: ['suspended', 'deleted'] } }, select: { id: true } });
      return t !== null;
    },
    async role(tenantId, hubUserId) {
      return roleAuHub(db, tenantId, hubUserId);
    },
  };
}

/**
 * Comptes de service (VER-283) : aucun tant que VER-283 n'est pas fusionné. Sans compte, aucun jeton de service n'est
 * émis : le refus est le comportement sûr par défaut.
 */
export const comptesServiceAbsents: ComptesService = {
  async portees() {
    return null;
  },
};

/** Lecture de l'ancien coffre chiffré par le Hub (table `coffre_secrets`), pour la migration seulement. */
export async function lireAncienCoffre(db: Pick<PrismaClient, 'coffreSecret'>): Promise<Array<{ id: string; tenantId: string; nom: string; genre: string; app: string | null; scelle: string }>> {
  return db.coffreSecret.findMany({ select: { id: true, tenantId: true, nom: true, genre: true, app: true, scelle: true }, orderBy: { creeLe: 'asc' } });
}

export async function effacerAncienCoffre(db: Pick<PrismaClient, 'coffreSecret'>, id: string): Promise<void> {
  await db.coffreSecret.delete({ where: { id } });
}

/** Les ports par défaut des routes : le Worker (URL par variable) et la base du Hub pour les espaces. */
export function portsParDefaut(): Ports {
  return {
    clients: clientCoffreCloudflare(process.env.COFFRE_WORKER_URL ?? ''),
    jetons: { espaces: espacesPrisma(prisma), comptes: comptesServiceAbsents } satisfies PortsJeton,
  };
}
