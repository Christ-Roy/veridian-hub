/**
 * Porte locale d'une app (CONTRAT-HUB §6bis.8.0.1, parente 29/11). Une app où un humain se connecte demande au Hub, avant d'ouvrir une connexion
 * locale (code, lien, mot de passe), si cette adresse doit passer par le rebond. La règle vit ici seule, les apps ne la recopient pas.
 *
 * Fermée si l'adresse est prouvée au Hub (son titulaire peut recevoir un lien : le rebond la sert), OU si la personne appartient à une
 * organisation à connexion obligatoire (§5.19.6 : seul le rebond lit l'obligation). Ouverte pour un compte non prouvé hors de toute organisation
 * obligatoire : relié sans preuve, il serait enfermé dehors, puisque le rebond refuse une adresse non prouvée. Inconnue du Hub : ouverte
 * (client d'avant le Hub, rattaché à sa première entrée par le Hub). Une lecture ratée lève : l'app répond alors 503, jamais « ouverte ».
 */
import type { PrismaClient } from '@prisma/client';

export type RaisonPorte = 'adresse_prouvee' | 'connexion_obligatoire' | 'adresse_non_prouvee' | 'inconnue';
export type PorteLocale = { fermee: boolean; raison: RaisonPorte };
type Db = Pick<PrismaClient, 'user' | 'tenantConnexion' | 'tenantMember' | 'tenant'>;

export async function porteLocale(db: Db, email: string): Promise<PorteLocale> {
  const adresse = email.trim().toLowerCase();
  const u = await db.user.findFirst({ where: { email: { equals: adresse, mode: 'insensitive' } }, select: { emailVerified: true, supabaseUserId: true } });
  if (!u) return { fermee: false, raison: 'inconnue' };
  if (u.emailVerified) return { fermee: true, raison: 'adresse_prouvee' };
  if (u.supabaseUserId && (await dansOrgObligatoire(db, u.supabaseUserId))) return { fermee: true, raison: 'connexion_obligatoire' };
  return { fermee: false, raison: 'adresse_non_prouvee' };
}

/** Propriétaire ou membre (non retiré) d'une organisation vivante dont la connexion est obligatoire. Exemptions comprises : elles valent au Hub. */
async function dansOrgObligatoire(db: Db, hubUserId: string): Promise<boolean> {
  const regles = await db.tenantConnexion.findMany({ where: { obligatoire: true }, select: { tenantId: true } });
  if (regles.length === 0) return false;
  const ids = regles.map((r) => r.tenantId);
  const membre = await db.tenantMember.findMany({ where: { userId: hubUserId, deletedAt: null, tenantId: { in: ids } }, select: { tenantId: true } });
  const n = await db.tenant.count({ where: { deletedAt: null, id: { in: ids }, OR: [{ userId: hubUserId }, { id: { in: membre.map((m) => m.tenantId) } }] } });
  return n > 0;
}
