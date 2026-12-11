/**
 * Secrets des clients OIDC, chiffrés au repos (docs/OIDC-FOURNISSEUR.md, « Clients »). AES-256-GCM, clé HKDF(AUTH_SECRET,
 * « veridian-oidc-clients »), IV aléatoire de 12 octets, sans données associées. Format figé, lu aussi par la tâche `hub-oidc` :
 * `base64url(iv) . base64url(chiffré || étiquette de 16 octets)`. Un secret en clair n'est montré qu'une fois (création, rotation),
 * jamais journalisé ni relu par l'administration.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

import { deriverCle, INFO_CLIENTS } from './cles';

const TAILLE_IV = 12;
const TAILLE_ETIQUETTE = 16;

export function chiffrerSecret(clair: string, env?: NodeJS.ProcessEnv): string {
  const iv = randomBytes(TAILLE_IV);
  const c = createCipheriv('aes-256-gcm', deriverCle(INFO_CLIENTS, env), iv);
  const chiffre = Buffer.concat([c.update(clair, 'utf8'), c.final(), c.getAuthTag()]);
  return `${iv.toString('base64url')}.${chiffre.toString('base64url')}`;
}

/** Lève sur un format inconnu, une clé changée ou un octet altéré : l'étiquette GCM est vérifiée. */
export function dechiffrerSecret(scelle: string, env?: NodeJS.ProcessEnv): string {
  const parties = scelle.split('.');
  if (parties.length !== 2) throw new Error('oidc : secret client, format inconnu');
  const iv = Buffer.from(parties[0], 'base64url');
  const tout = Buffer.from(parties[1], 'base64url');
  if (iv.length !== TAILLE_IV || tout.length <= TAILLE_ETIQUETTE) throw new Error('oidc : secret client, format inconnu');
  const d = createDecipheriv('aes-256-gcm', deriverCle(INFO_CLIENTS, env), iv);
  d.setAuthTag(tout.subarray(tout.length - TAILLE_ETIQUETTE));
  return Buffer.concat([d.update(tout.subarray(0, tout.length - TAILLE_ETIQUETTE)), d.final()]).toString('utf8');
}

/** 256 bits d'aléa : un secret neuf, à montrer une fois. */
export const genererSecret = (): string => randomBytes(32).toString('base64url');

/** Identifiant public d'un client : lisible (`<app>-<aléa>`), jamais devinable d'un autre. */
export const genererClientId = (app: string): string => `${app}-${randomBytes(9).toString('base64url').replace(/[-_]/g, 'x')}`;
