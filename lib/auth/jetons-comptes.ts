/**
 * Jetons OAuth des comptes (`hub_app.accounts`) chiffrés au repos (VER-290, docs/JETONS-AU-REPOS.md). Trousseau et format :
 * `oidc/jetons.mjs`, module unique partagé avec la tâche hub-oidc.
 *
 * - Une connexion Google ou Microsoft ne garde AUCUN jeton (`sansJetons`, branché sur l'adaptateur Auth.js) : le Hub n'en a pas l'usage.
 * - L'envoi Gmail (Mail Gateway) garde le jeton rafraîchi et le jeton d'accès, scellés, liés à leur ligne (fournisseur, compte, colonne).
 * - `rechiffrerComptes` convertit ce qui reste d'avant VER-290 et ce qui est scellé sous une clé qui n'est plus en tête (rotation) ;
 *   `etatJetons` mesure, sans rien lire en clair, ce qui reste. `hub jetons etat|tourner`.
 * Le mot de passe d'un compte `credentials` (empreinte bcrypt rangée dans `access_token`) n'est pas un jeton : il n'est pas touché.
 */
import type { Prisma, PrismaClient } from '@prisma/client';

import { cleDe, estScelle, lireTrousseau, ouvrir, sceller, TrousseauAbsent } from '@/oidc/jetons.mjs';

export { TrousseauAbsent };

type Trousseau = ReturnType<typeof lireTrousseau>;
type ColonneJeton = 'refresh_token' | 'access_token';
type Ligne = { provider: string; providerAccountId: string };

/** Le trousseau de l'environnement ; refus net s'il manque (aucun jeton ne s'écrit en clair). */
export function trousseauJetons(env: NodeJS.ProcessEnv = process.env): Trousseau {
  return lireTrousseau(env.JETONS_CLES);
}

const contexte = (l: Ligne, c: ColonneJeton) => `accounts|${l.provider}|${l.providerAccountId}|${c}`;

export function scellerJeton(l: Ligne, c: ColonneJeton, clair: string, t: Trousseau = trousseauJetons()): string {
  return sceller(t, clair, contexte(l, c));
}

/** Le jeton en clair (en mémoire seulement), ou null. Une valeur d'avant VER-290 est rendue telle quelle jusqu'à sa conversion. */
export function ouvrirJeton(l: Ligne, c: ColonneJeton, valeur: string | null | undefined, t?: Trousseau): string | null {
  if (!valeur) return null;
  return estScelle(valeur) ? ouvrir(t ?? trousseauJetons(), valeur, contexte(l, c)) : valeur;
}

/** Ce que l'adaptateur Auth.js écrit d'une connexion OAuth : l'identité seule, jamais les jetons du fournisseur. */
export function sansJetons<T extends { type?: string; refresh_token?: unknown; access_token?: unknown; id_token?: unknown }>(compte: T): T {
  if (compte.type === 'credentials') return compte;
  return { ...compte, refresh_token: undefined, access_token: undefined, id_token: undefined };
}

/** L'adaptateur Auth.js dont `linkAccount` n'écrit que l'identité (`sansJetons`). */
export function adaptateurSansJetons<A extends { linkAccount?: (compte: never) => unknown }>(base: A): A {
  const lier = base.linkAccount;
  if (!lier) return base;
  return { ...base, linkAccount: ((compte: Parameters<typeof lier>[0]) => lier(sansJetons(compte as never) as never)) as A['linkAccount'] };
}

type Db = Pick<PrismaClient, 'account' | '$queryRawUnsafe'>;

/** Convertit les jetons des comptes : rend le nombre de lignes modifiées. Chaque écriture compare la valeur lue (une course gagne). */
export async function rechiffrerComptes(db: Db, t: Trousseau = trousseauJetons()): Promise<number> {
  const lignes = await db.account.findMany({
    where: { provider: { not: 'credentials' }, OR: [{ refresh_token: { not: null } }, { access_token: { not: null } }, { id_token: { not: null } }] },
    select: { id: true, provider: true, providerAccountId: true, refresh_token: true, access_token: true, id_token: true },
  });
  let n = 0;
  for (const l of lignes) {
    const aJour = (v: string | null) => !v || (estScelle(v) && cleDe(v) === t.active.id);
    if (aJour(l.refresh_token) && aJour(l.access_token) && !l.id_token) continue;
    const data: Prisma.AccountUpdateManyMutationInput = { id_token: null };
    if (!l.refresh_token) {
      // Connexion seule : le jeton d'accès n'a pas d'usage au Hub, il part (et il a expiré depuis longtemps).
      data.access_token = null;
    } else {
      data.refresh_token = scellerJeton(l, 'refresh_token', ouvrirJeton(l, 'refresh_token', l.refresh_token, t) ?? '', t);
      const acces = ouvrirJeton(l, 'access_token', l.access_token, t);
      data.access_token = acces ? scellerJeton(l, 'access_token', acces, t) : null;
    }
    const r = await db.account.updateMany({ where: { id: l.id, refresh_token: l.refresh_token, access_token: l.access_token, id_token: l.id_token }, data });
    n += r.count;
  }
  return n;
}

export type EtatJetons = {
  cle_active: string;
  cles: string[];
  comptes: { en_clair: number; par_cle: Record<string, number> };
  oidc: { en_clair: number; par_cle: Record<string, number> };
};

/** Ce qui reste en clair, et sous quelle clé est scellé le reste. Aucune valeur n'est lue. */
export async function etatJetons(db: Db, t: Trousseau = trousseauJetons()): Promise<EtatJetons> {
  const comptes = await db.$queryRawUnsafe<{ cle: string | null; n: number }[]>(
    `SELECT CASE WHEN v LIKE 'j1.%' THEN split_part(v, '.', 2) END AS cle, count(*)::int AS n
       FROM hub_app.accounts, LATERAL unnest(ARRAY[refresh_token, access_token, id_token]) AS v
      WHERE provider <> 'credentials' AND v IS NOT NULL GROUP BY 1`,
  );
  const oidc = await db.$queryRawUnsafe<{ cle: string | null; n: number }[]>(
    `SELECT CASE WHEN payload ? 'j' THEN split_part(payload->>'j', '.', 2) END AS cle, count(*)::int AS n FROM hub_app.oidc_payloads GROUP BY 1`,
  );
  const resume = (rows: { cle: string | null; n: number }[]) => ({
    en_clair: rows.filter((r) => !r.cle).reduce((s, r) => s + r.n, 0),
    par_cle: Object.fromEntries(rows.filter((r) => r.cle).map((r) => [r.cle as string, r.n])),
  });
  return { cle_active: t.active.id, cles: t.cles.map((c) => c.id), comptes: resume(comptes), oidc: resume(oidc) };
}
