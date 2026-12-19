/**
 * Couper la connexion d'un espace à un fournisseur (VER-291, « supprimer mes données et révoquer l'accès ») : le jeton est RÉVOQUÉ chez le
 * fournisseur quand il publie un point de révocation (Google), la ligne est effacée, et sa version au coffre (Worker) est oubliée.
 * Avant, l'admin effaçait la seule ligne : le jeton restait valable chez Google et sa valeur restait au coffre.
 * Microsoft et Infomaniak ne publient pas de révocation d'un jeton de renouvellement : effacé chez nous, il expire chez eux (90 jours au plus).
 */
import type { PrismaClient } from '@prisma/client';

import { fetchGarde } from '@/lib/federation/sortie';
import { secretsHubCourant, type SecretsHub } from '@/lib/coffre/secrets';
import { oublier } from '@/lib/coffre/versions';
import { emplacementConnexion, jetonsDe, type Deps } from './connexion';

/** Points de révocation publiés (RFC 7009). */
export const REVOCATION: Readonly<Record<string, string>> = { google: 'https://oauth2.googleapis.com/revoke' };

export type Coupure = { effacees: number; revocation: 'faite' | 'refusee' | 'sans_point' | 'illisible' | 'aucune' };

type Db = Pick<PrismaClient, 'fournisseurConnexion'>;

export async function couperFournisseur(db: Db, tenantId: string, cle: string, d: Deps = {}, secrets: SecretsHub = secretsHubCourant()): Promise<Coupure> {
  const lignes = await db.fournisseurConnexion.findMany({ where: { tenantId, fournisseur: cle }, select: { id: true, tenantId: true, fournisseur: true, accesChiffre: true, refreshChiffre: true } });
  let revocation: Coupure['revocation'] = 'aucune';
  let effacees = 0;
  for (const l of lignes) {
    const point = REVOCATION[cle];
    if (!point) revocation = 'sans_point';
    else {
      const j = await jetonsDe(secrets, l).catch(() => null);
      const jeton = j?.refresh || j?.acces;
      if (!jeton) revocation = 'illisible';
      else {
        try {
          const r = await (d.fetchImpl ?? fetchGarde)(point, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ token: jeton }).toString(),
            signal: AbortSignal.timeout(5000),
          });
          // 400 invalid_token : déjà révoqué ou expiré chez Google, l'accès est coupé.
          revocation = r.ok || r.status === 400 ? 'faite' : 'refusee';
        } catch {
          revocation = 'refusee';
        }
      }
    }
    const { count } = await db.fournisseurConnexion.deleteMany({ where: { id: l.id, refreshChiffre: l.refreshChiffre } });
    if (count) {
      effacees += count;
      await oublier(secrets, emplacementConnexion(tenantId, cle), l.refreshChiffre || l.accesChiffre);
    }
  }
  return { effacees, revocation };
}

/** Toutes les connexions de ces espaces : appelée à la suppression d'un compte (ses organisations partent avec lui). */
export async function couperTousLesFournisseurs(db: Db, tenantIds: readonly string[], d: Deps = {}, secrets?: SecretsHub): Promise<Coupure[]> {
  if (!tenantIds.length) return [];
  const paires = await db.fournisseurConnexion.findMany({ where: { tenantId: { in: [...tenantIds] } }, select: { tenantId: true, fournisseur: true }, distinct: ['tenantId', 'fournisseur'] });
  const r: Coupure[] = [];
  for (const p of paires) r.push(await couperFournisseur(db, p.tenantId, p.fournisseur, d, secrets));
  return r;
}
