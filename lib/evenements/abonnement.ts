/**
 * Abonnement d'une source d'événements (VER-284). Le secret Standard Webhooks vit au Worker coffre-clients, sous l'organisation de
 * l'abonnement, et nulle part ailleurs : la colonne `secret_chiffre` a été retirée (migration coffre_sans_repli). Le secret n'est lu que le temps d'une
 * vérification, jamais journalisé.
 */
import { createHash } from 'node:crypto';

import type { PrismaClient } from '@prisma/client';

import { secretsHubCourant, type SecretsHub } from '@/lib/coffre/secrets';

/** Genre du secret au Worker (décision C). */
export const GENRE_ABONNEMENT = 'abonnement-evenement';

/** Nom du secret au Worker : déterministe, sans les caractères libres de la source ni de la clé externe. */
export const nomAbonnement = (source: string, cleExterne: string): string =>
  `abo-${createHash('sha256').update(`${source}\0${cleExterne}`).digest('hex').slice(0, 40)}`;

type Db = Pick<PrismaClient, 'evenementAbonnement'>;

export async function poserAbonnement(
  db: Db,
  d: { tenantId: string; source: string; cleExterne: string; secret: string },
  secrets: SecretsHub = secretsHubCourant(),
): Promise<void> {
  // Le Worker d'abord, et seul : sans lui, rien n'est écrit (`coffre_indisponible`). La ligne ne porte que l'identité de l'abonnement.
  await secrets.ecrire(d.tenantId, nomAbonnement(d.source, d.cleExterne), GENRE_ABONNEMENT, d.secret);
  await db.evenementAbonnement.upsert({
    where: { source_cleExterne: { source: d.source, cleExterne: d.cleExterne } },
    create: { tenantId: d.tenantId, source: d.source, cleExterne: d.cleExterne },
    update: { tenantId: d.tenantId },
  });
}

/** `null` si aucun abonnement : l'appelant répond comme pour une mauvaise signature, on ne dit pas quels espaces existent. */
export async function lireAbonnement(
  db: Db,
  source: string,
  cleExterne: string,
  secrets: SecretsHub = secretsHubCourant(),
): Promise<{ tenantId: string; secret: string } | null> {
  const a = await db.evenementAbonnement.findUnique({ where: { source_cleExterne: { source, cleExterne } } });
  if (!a) return null;
  const secret = await secrets.lire(a.tenantId, nomAbonnement(source, cleExterne));
  return secret === null ? null : { tenantId: a.tenantId, secret };
}
