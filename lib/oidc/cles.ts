/**
 * Clés du fournisseur OIDC du Hub (docs/OIDC-FOURNISSEUR.md, « Clés »). Toutes dérivées d'`AUTH_SECRET` par HKDF-SHA256, sel vide,
 * 32 octets, une info par usage : aucune variable nouvelle dans `nomad/jobs/hub`. La tâche `hub-oidc` dérive les mêmes, à l'octet près
 * (`AUTH_SECRET` lu en UTF-8). Conséquence assumée : changer `AUTH_SECRET` coupe les sessions OIDC et oblige à réémettre les secrets clients.
 */
import { hkdfSync } from 'node:crypto';

export const INFO_INTERNE = 'veridian-oidc-interne';
export const INFO_CLIENTS = 'veridian-oidc-clients';

export class CleOidcIndisponible extends Error {
  constructor() {
    super('oidc : AUTH_SECRET absente');
    this.name = 'CleOidcIndisponible';
  }
}

/** Lève sans `AUTH_SECRET` : rien ne se signe ni ne se vérifie avec une clé vide (fermé par défaut). */
export function deriverCle(info: typeof INFO_INTERNE | typeof INFO_CLIENTS, env: NodeJS.ProcessEnv = process.env): Buffer {
  const maitre = env.AUTH_SECRET;
  if (!maitre) throw new CleOidcIndisponible();
  return Buffer.from(hkdfSync('sha256', Buffer.from(maitre, 'utf8'), Buffer.alloc(0), info, 32));
}
