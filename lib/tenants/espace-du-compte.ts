/**
 * L'espace où ce compte agit : celui dont il est propriétaire, sinon celui où il est membre (`tenant_members`).
 * Seule lecture de l'appartenance pour les pages (nom affiché, membres, droit d'inviter). Lecture seule : l'écriture reste à `lib/tenants/membres.ts`.
 * Remplace l'ancien modèle Workspace / workspace_members (retiré, 16/12).
 */
import type { PrismaClient } from '@prisma/client';

export type EspaceDuCompte = {
  tenantId: string;
  /** Nom affiché de l'organisation, sinon le nom du tenant. */
  nom: string;
  role: 'owner' | 'admin' | 'member';
  /** Membres hors propriétaire, vivants. */
  nbMembres: number;
};

type Db = Pick<PrismaClient, 'tenant' | 'tenantMember' | 'organisation'>;

export async function espaceDuCompte(db: Db, hubUserId: string): Promise<EspaceDuCompte | null> {
  let tenant = await db.tenant.findFirst({
    where: { userId: hubUserId, deletedAt: null },
    select: { id: true, name: true },
    orderBy: { createdAt: 'asc' },
  });
  let role: string = 'owner';
  if (!tenant) {
    const ligne = await db.tenantMember.findFirst({
      where: { userId: hubUserId, deletedAt: null },
      select: { tenantId: true, role: true },
      orderBy: { joinedAt: 'asc' },
    });
    if (!ligne) return null;
    tenant = await db.tenant.findFirst({ where: { id: ligne.tenantId, deletedAt: null }, select: { id: true, name: true } });
    if (!tenant) return null;
    role = ligne.role;
  }
  const org = await db.organisation.findUnique({ where: { tenantId: tenant.id }, select: { nomAffiche: true } });
  const nbMembres = await db.tenantMember.count({ where: { tenantId: tenant.id, deletedAt: null, NOT: { userId: hubUserId } } });
  return {
    tenantId: tenant.id,
    nom: org?.nomAffiche || tenant.name,
    role: role === 'owner' || role === 'admin' ? role : 'member',
    nbMembres,
  };
}
