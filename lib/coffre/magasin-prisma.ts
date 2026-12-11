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
import type { ComptesService, EchangeurRfc8693, Portee, PortsJeton } from './jeton-coffre';
import { PORTEES_COFFRE } from '@/lib/mcp/echange';
import { echangerPourApp, TYPE_JETON_ACCES } from '@/lib/mcp/echange';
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
 * Comptes de service (VER-283) : portées coffre d'un compte d'ORGANISATION (jamais un compte plateforme), tirées de la base.
 * Compte inconnu, révoqué, d'une autre organisation : null (aucun jeton).
 */
export function comptesServicePrisma(db: Pick<PrismaClient, 'oauthServiceAccount'>): ComptesService {
  return {
    async portees(tenantId, compte) {
      const c = await db.oauthServiceAccount.findUnique({ where: { id: compte } });
      if (!c || c.revokedAt || c.tenantId === null || c.tenantId !== tenantId) return null;
      return c.scopes.filter((s): s is Portee => (PORTEES_COFFRE as readonly string[]).includes(s));
    },
  };
}

/** L'échange RFC 8693 réel (lib/mcp/echange.ts), audience `coffre`. */
export function echangeurCoffrePrisma(db: Parameters<typeof echangerPourApp>[0]): EchangeurRfc8693 {
  return {
    async echanger(a) {
      const r = await echangerPourApp(db, { subject_token: a.jetonSujet, subject_token_type: TYPE_JETON_ACCES, audience: a.audience, scope: a.portees.join(' '), veridian_org: a.tenantId });
      return r.access_token;
    },
  };
}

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
    jetons: { espaces: espacesPrisma(prisma), comptes: comptesServicePrisma(prisma) } satisfies PortsJeton,
  };
}
