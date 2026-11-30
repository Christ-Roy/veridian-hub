/**
 * Accès d'un compte aux apps réservées (`tenant_apps`) : UNE fonction, DEUX usages (parente, 30/11, correctif de fond de VER-279).
 *
 * - « affichage » (tableau de bord, menus) : ouvert par défaut (Robert, 29/11 : « tout doit etre natif et ouvert completement »).
 * - « action » (porte MCP, délégation, rebond, emprunt : tout ce qui agit dans une app) : ouvert par défaut ET aucune coupure explicite
 *   ET une organisation vivante (ni suspendue, ni supprimée, ni écartée par la preuve) ET son espace dans l'app noté au Hub
 *   (`metadata.<app>`, `idEspaceMeta`), jamais supposé. Une activation explicite (`enabled=true`) ou l'organisation qui a coché l'app
 *   (`appsParOrganisation`, option A du 25/11) ouvre comme avant.
 *   Pourquoi : le 30/11, « ouvert par défaut » lu tel quel aux portes a montré à l'IA les apps d'une organisation suspendue (cas 26) et
 *   délivré un jeton vers une app jamais ouverte (cas 23).
 * - `espace: 'peut_naitre'` : le rebond seul, où la première entrée CRÉE l'espace (bounce/complete). La suspension y est lue à part.
 *
 * Apps réservées par conception (`APPS_RESERVEES`) : fermées sans activation explicite, quel que soit l'usage.
 * Une garde de contrat (`__tests__/contrat/acces-portes.test.ts`) oblige chaque porte à appeler « action ».
 */
import type { PrismaClient } from '@prisma/client';

import { idEspaceMeta } from '@/lib/apps/espace-note';

import { GATED_APP_KEYS, OUVERTES_PAR_DEFAUT } from './index';
import { appsParOrganisation } from './organisation';

/** Fermées sans activation explicite, par conception : le CMS s'éteint (29/11). Toute app réservée ajoutée ici l'est pour tous les usages. */
export const APPS_RESERVEES: readonly string[] = ['cms'];

/** Clé `tenant_apps` (et registre MCP) → clé de la note d'espace sur le tenant (`metadata.<app>`). */
export const NOTE_ESPACE: Record<string, string> = { twenty: 'crm', analytics: 'analytics', academy: 'academy', cms: 'cms', builder: 'builder' };

/**
 * Ouvertes seulement là où leur espace existe, à tous les usages (30/11) : Builder n'a pas de case à cocher, son espace naît à la
 * première entrée de l'utilisateur (lib/oidc/premiere-entree.ts). Réservée par conception (parente, 30/11) : sans espace, rien.
 */
export const OUVERTES_PAR_ESPACE: readonly string[] = ['builder'];

export type Usage = 'affichage' | 'action';
type Db = Pick<PrismaClient, 'tenantApp' | 'tenant' | 'tenantMember' | 'organisation'>;
export type OptionsAcces = {
  /** Seulement par CETTE organisation (délégation : le jeton vise un tenant). */
  tenantId?: string;
  /** Organisations que la preuve de l'appelant n'ouvre pas : elles ne comptent pas. */
  sauf?: readonly string[];
  /** Rebond seul : l'espace naîtra à la première entrée, il n'est pas exigé. */
  espace?: 'exige' | 'peut_naitre';
};

/** Ouverte par défaut pour cette clé (jamais une réservée). */
const parDefaut = (k: string) => OUVERTES_PAR_DEFAUT.includes(k) && !APPS_RESERVEES.includes(k);

/**
 * Parmi `cles`, celles que ce compte peut voir (« affichage ») ou utiliser (« action »). Une lecture ratée n'ouvre rien.
 */
export async function appsAccessibles(db: Db, hubUserId: string, cles: readonly string[], usage: Usage, o: OptionsAcces = {}): Promise<Set<string>> {
  if (!cles.length) return new Set();
  try {
    const lignes = await db.tenantApp.findMany({ where: { userId: hubUserId, appKey: { in: [...cles] } }, select: { appKey: true, enabled: true } });
    const ligne = new Map<string, boolean>();
    for (const l of lignes ?? []) ligne.set(l.appKey, l.enabled !== false);
    const ouvertes = new Set<string>();
    const aVerifier: string[] = [];
    for (const k of cles) {
      const l = ligne.get(k);
      if (l === true) ouvertes.add(k);
      else if (l === undefined && OUVERTES_PAR_ESPACE.includes(k)) aVerifier.push(k);
      else if (l === undefined && parDefaut(k)) {
        if (usage === 'affichage' || o.espace === 'peut_naitre') ouvertes.add(k);
        else aVerifier.push(k);
      }
      // l === false : coupure explicite. Réservée sans ligne : fermée.
    }
    if (aVerifier.length) for (const k of Array.from(await avecEspaceVivant(db, hubUserId, aVerifier, o))) ouvertes.add(k);
    for (const k of Array.from(await appsParOrganisation(db, hubUserId, o.tenantId, [...(o.sauf ?? [])]))) if (cles.includes(k)) ouvertes.add(k);
    return ouvertes;
  } catch {
    return new Set();
  }
}

/** Une seule app : `appsAccessibles` pour une clé. */
export async function appAccessible(db: Db, hubUserId: string, cle: string, usage: Usage, o: OptionsAcces = {}): Promise<boolean> {
  return (await appsAccessibles(db, hubUserId, [cle], usage, o)).has(cle);
}

/** Les apps de `cles` dont une organisation VIVANTE de ce compte (la sienne ou celle dont il est membre) a l'espace noté au Hub. */
async function avecEspaceVivant(db: Db, hubUserId: string, cles: readonly string[], o: OptionsAcces): Promise<Set<string>> {
  const membre = await db.tenantMember.findMany({ where: { userId: hubUserId, deletedAt: null, ...(o.tenantId ? { tenantId: o.tenantId } : {}) }, select: { tenantId: true } });
  const vivants = await db.tenant.findMany({
    where: { deletedAt: null, status: { notIn: ['suspended', 'deleted'] }, OR: [{ userId: hubUserId }, { id: { in: membre.map((m) => m.tenantId) } }], ...(o.tenantId ? { id: o.tenantId } : {}) },
    select: { id: true, metadata: true },
  });
  const sauf = new Set(o.sauf ?? []);
  const res = new Set<string>();
  for (const t of vivants) {
    if (sauf.has(t.id)) continue;
    for (const k of cles) if (NOTE_ESPACE[k] && idEspaceMeta(t.metadata, NOTE_ESPACE[k])) res.add(k);
  }
  return res;
}

/** Toutes les clés gérées ici, pour une lecture complète (tableau de bord). */
export const CLES_GEREES: readonly string[] = GATED_APP_KEYS;
