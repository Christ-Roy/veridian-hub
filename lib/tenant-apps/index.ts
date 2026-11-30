/**
 * Activation des apps « réservées » par compte (`tenant_apps`).
 *
 * Modèle (Robert, 29/11, VER-279 : « tout doit etre natif et ouvert completement […] les curieux que je ne connais pas doivent avoir
 * tout dans la limite du freemium ») : OUVERT PAR DÉFAUT. Sans ligne, le CRM, Analytics et Academy sont ouverts à tout compte ; une
 * ligne `enabled=false` est une coupure explicite (`hub app-access … --enabled false`), qui tient. Remplace le « défaut OFF » du
 * 29/05 et l'activation d'Academy à la main du 22/11.
 *   - Le CMS reste réservé (il s'éteint) : ouvert seulement par une ligne `enabled=true`.
 *   - Prospection et Mail ne passent pas ici (toujours ouverts).
 */

import type { PrismaClient } from '@prisma/client';

import { appsParOrganisation } from './organisation';

/** Apps gérées par le système d'activation par compte. */
export const GATED_APP_KEYS = ['twenty', 'analytics', 'cms', 'academy', 'builder'] as const;
export type GatedAppKey = (typeof GATED_APP_KEYS)[number];

/** Ouvertes à tout compte sans ligne (29/11). Le CMS n'y est pas : il s'éteint. */
export const OUVERTES_PAR_DEFAUT: readonly string[] = ['twenty', 'analytics', 'academy', 'builder'];

/**
 * Parmi `cles`, celles qui sont ouvertes à ce compte, d'après ses lignes : une ligne `enabled=true` ouvre, `enabled=false` coupe,
 * sans ligne c'est le défaut (ouvert pour `OUVERTES_PAR_DEFAUT`). Une ligne sans champ `enabled` vaut ouverte (lecture filtrée).
 * Seule règle : le tableau de bord, le rebond, la porte MCP et la délégation la lisent toutes.
 */
export function ouvertesSelonLignes(cles: readonly string[], lignes: ReadonlyArray<{ appKey: string; enabled?: boolean | null }>): Set<string> {
  const etat = new Map<string, boolean>();
  for (const l of lignes) etat.set(l.appKey, l.enabled !== false);
  return new Set(cles.filter((k) => etat.get(k) ?? OUVERTES_PAR_DEFAUT.includes(k)));
}

/** Les mêmes, lues en base pour un compte (une requête). */
export async function appsOuvertesParmi(db: Pick<PrismaClient, 'tenantApp'>, userUuid: string, cles: readonly string[]): Promise<Set<string>> {
  if (!cles.length) return new Set();
  const lignes = await db.tenantApp.findMany({ where: { userId: userUuid, appKey: { in: [...cles] } }, select: { appKey: true, enabled: true } });
  return ouvertesSelonLignes(cles, lignes ?? []);
}

/** True si `key` est une app gated valide. */
export function isGatedAppKey(key: string): key is GatedAppKey {
  return (GATED_APP_KEYS as readonly string[]).includes(key);
}

/**
 * Retourne l'ensemble des apps réservées OUVERTES pour un compte (par son UUID
 * bridge) : ses lignes, le défaut ouvert (`ouvertesSelonLignes`), et ce que son organisation a coché.
 *
 * Best-effort : toute erreur DB renvoie un Set vide (le dashboard reste
 * affichable, toutes les apps gated retombent OFF — fail-safe : on ne
 * révèle JAMAIS une app par accident sur une erreur).
 */
export async function getEnabledGatedApps(
  prisma: Pick<PrismaClient, 'tenantApp' | 'tenant' | 'tenantMember' | 'organisation'>,
  userUuidValue: string,
): Promise<Set<GatedAppKey>> {
  try {
    const rows = await prisma.tenantApp.findMany({
      where: { userId: userUuidValue },
      select: { appKey: true, enabled: true },
    });
    const enabled = new Set<GatedAppKey>();
    for (const app of Array.from(ouvertesSelonLignes(GATED_APP_KEYS, rows))) {
      if (isGatedAppKey(app)) enabled.add(app);
    }
    for (const app of Array.from(await appsParOrganisation(prisma, userUuidValue))) enabled.add(app);
    return enabled;
  } catch {
    // Fail-safe : sur erreur DB, aucune app gated n'est révélée.
    return new Set<GatedAppKey>();
  }
}

/**
 * Active ou désactive une app gated pour un tenant (upsert idempotent).
 * Utilisé par l'Admin API. Retourne l'état final `{ appKey, enabled }`.
 */
export async function setTenantAppEnabled(
  prisma: Pick<PrismaClient, 'tenantApp'>,
  params: {
    userUuid: string;
    appKey: GatedAppKey;
    enabled: boolean;
    actorEmail?: string | null;
  },
): Promise<{ appKey: GatedAppKey; enabled: boolean }> {
  const { userUuid, appKey, enabled, actorEmail } = params;
  await prisma.tenantApp.upsert({
    where: { userId_appKey: { userId: userUuid, appKey } },
    create: {
      userId: userUuid,
      appKey,
      enabled,
      enabledAt: enabled ? new Date() : null,
      enabledBy: enabled ? (actorEmail ?? null) : null,
    },
    update: {
      enabled,
      enabledAt: enabled ? new Date() : null,
      enabledBy: enabled ? (actorEmail ?? null) : null,
    },
  });
  return { appKey, enabled };
}
