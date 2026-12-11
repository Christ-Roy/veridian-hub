/**
 * Implémentation par défaut des ports du coffre, sur Prisma (VER-284). Seul fichier de lib/coffre/ qui parle à Prisma,
 * avec magasin.ts et magasin-memoire.ts (contrat : __tests__/contrat/coffre-sans-prisma.test.ts).
 */
import type { PrismaClient } from '@prisma/client';

import { roleAuHub } from '@/lib/delegation/interrupteur';
import { prisma } from '@/lib/prisma';

import { DoublonNom, type EspacesCoffre, type FiltreScelle, type JournalCoffre, type MagasinCoffre, type Meta, type NouveauScelle, type PortsCoffre, type Scelle } from './magasin';

/** Colonnes d'une liste : sans scellé ni empreinte. Ajouter `scelle` ici briserait le contrat (__tests__/contrat/coffre-sans-valeur.test.ts). */
const META = { id: true, tenantId: true, nom: true, genre: true, app: true, fin: true, creeLe: true, tourneLe: true, dernierUsage: true, auteur: true } as const;

const where = (f: FiltreScelle) => ({ tenantId: f.tenantId, ...(f.id !== undefined ? { id: f.id } : {}), ...(f.app !== undefined ? { app: f.app } : {}), ...(f.nom !== undefined ? { nom: f.nom } : {}) });

export function magasinPrisma(db: Pick<PrismaClient, 'coffreSecret'>): MagasinCoffre {
  return {
    async inserer(n: NouveauScelle): Promise<Meta> {
      try {
        return (await db.coffreSecret.create({ data: n, select: META })) as unknown as Meta;
      } catch (err) {
        if ((err as { code?: string }).code === 'P2002') throw new DoublonNom();
        throw err;
      }
    },
    async trouver(f: FiltreScelle): Promise<Scelle | null> {
      return (await db.coffreSecret.findFirst({ where: where(f) })) as Scelle | null;
    },
    async lister(tenantId: string): Promise<Meta[]> {
      return (await db.coffreSecret.findMany({ where: { tenantId }, orderBy: { nom: 'asc' }, select: META })) as unknown as Meta[];
    },
    async mettreAJour(id, tenantId, champs): Promise<Meta> {
      const r = await db.coffreSecret.updateMany({ where: { id, tenantId }, data: champs });
      if (r.count === 0) throw new Error('coffre : ligne absente du tenant');
      return (await db.coffreSecret.findFirst({ where: { id, tenantId }, select: META })) as unknown as Meta;
    },
    async supprimer(id, tenantId): Promise<boolean> {
      const r = await db.coffreSecret.deleteMany({ where: { id, tenantId } });
      return r.count > 0;
    },
    async marquerUsage(id, tenantId, quand): Promise<void> {
      await db.coffreSecret.updateMany({ where: { id, tenantId }, data: { dernierUsage: quand } });
    },
  };
}

export function journalPrisma(db: Pick<PrismaClient, 'auditLog'>): JournalCoffre {
  return {
    async ecrire(e) {
      await db.auditLog.create({ data: { action: e.action, actor: e.actor, targetType: 'tenant', targetId: e.tenantId, payload: e.payload } });
    },
  };
}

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

/** Les ports par défaut : Prisma, injecté partout où le service est appelé. */
export function portsParDefaut(): PortsCoffre {
  return { magasin: magasinPrisma(prisma), journal: journalPrisma(prisma), espaces: espacesPrisma(prisma) };
}
