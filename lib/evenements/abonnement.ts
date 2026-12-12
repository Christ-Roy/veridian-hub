/**
 * Abonnement d'une source d'événements (VER-284, gabarit de portage). Le secret Standard Webhooks vit au Worker coffre-clients,
 * sous l'organisation de l'abonnement. La colonne chiffrée n'est plus écrite ; elle ne sert qu'au repli de lecture
 * (`[coffre][legacy]`) jusqu'à la migration. Le secret n'est lu que le temps d'une vérification, jamais journalisé.
 */
import { createHash } from 'node:crypto';

import type { PrismaClient } from '@prisma/client';

import { coffreIndisponible, lireAvecRepli } from '@/lib/coffre/bascule';
import { secretsHubCourant, type SecretsHub } from '@/lib/coffre/secrets';
import { chiffrer, dechiffrer } from '@/lib/ia/coffre';

/** Nom de la table (migrateur, journaux). */
export const TABLE_ABONNEMENT = 'evenement_abonnement';
/** Genre du secret au Worker (décision C). */
export const GENRE_ABONNEMENT = 'abonnement-evenement';

/** Nom du secret au Worker : déterministe, sans les caractères libres de la source ni de la clé externe. */
export const nomAbonnement = (source: string, cleExterne: string): string =>
  `abo-${createHash('sha256').update(`${source}\0${cleExterne}`).digest('hex').slice(0, 40)}`;

type Db = Pick<PrismaClient, 'evenementAbonnement'>;

export async function poserAbonnement(
  db: Db,
  d: { tenantId: string; source: string; cleExterne: string; secret: string },
  env?: NodeJS.ProcessEnv,
  secrets: SecretsHub = secretsHubCourant(),
): Promise<void> {
  // La colonne chiffrée reste vide : le secret n'est plus écrit à la base du Hub. Seule exception : le Worker n'est pas
  // encore câblé ou ne répond pas ; l'ancienne colonne chiffrée garde alors le secret (le migrateur le portera ensuite),
  // pour qu'un allumage de Notifuse ne casse pas en attendant.
  let secretChiffre = '';
  try {
    await secrets.ecrire(d.tenantId, nomAbonnement(d.source, d.cleExterne), GENRE_ABONNEMENT, d.secret);
  } catch (e) {
    if (!coffreIndisponible(e)) throw e;
    secretChiffre = chiffrer(d.secret, env);
    console.warn(JSON.stringify({ tag: '[coffre][legacy]', table: TABLE_ABONNEMENT, msg: 'Worker indisponible : écrit dans la colonne chiffrée' }));
  }
  await db.evenementAbonnement.upsert({
    where: { source_cleExterne: { source: d.source, cleExterne: d.cleExterne } },
    create: { tenantId: d.tenantId, source: d.source, cleExterne: d.cleExterne, secretChiffre },
    update: { tenantId: d.tenantId, secretChiffre },
  });
}

/** `null` si aucun abonnement : l'appelant répond comme pour une mauvaise signature, on ne dit pas quels espaces existent. */
export async function lireAbonnement(
  db: Db,
  source: string,
  cleExterne: string,
  env?: NodeJS.ProcessEnv,
  secrets: SecretsHub = secretsHubCourant(),
): Promise<{ tenantId: string; secret: string } | null> {
  const a = await db.evenementAbonnement.findUnique({ where: { source_cleExterne: { source, cleExterne } } });
  if (!a) return null;
  const secret = await lireAvecRepli({
    table: TABLE_ABONNEMENT,
    worker: () => secrets.lire(a.tenantId, nomAbonnement(source, cleExterne)),
    legacy: () => (a.secretChiffre ? dechiffrer(a.secretChiffre, env) : null),
  });
  return secret === null ? null : { tenantId: a.tenantId, secret };
}
