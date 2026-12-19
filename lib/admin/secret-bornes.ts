/**
 * Bornes de la clé statique `x-admin-secret` (VER-298, 2.3.3). La CLI `hub` et la batterie s'en servent : on la garde,
 * mais elle ne passe que depuis les adresses de la flotte. Variable `ADMIN_IP_AUTORISEES` (job Nomad, facultative) :
 * liste séparée par des virgules, adresses IPv4 ou IPv6 exactes et plages CIDR IPv4. Le tailnet (100.64.0.0/10) passe toujours.
 * Variable absente ou vide : pas de borne (comportement d'avant), avertissement journalisé.
 * Entrée illisible : ignorée, elle n'ouvre rien.
 */
import { isIP } from 'node:net';

/** IPv4 en entier 32 bits, `null` si ce n'est pas une IPv4 stricte. */
function versEntier(ip: string): number | null {
  if (isIP(ip) !== 4) return null;
  return ip.split('.').reduce((acc, octet) => ((acc << 8) | Number(octet)) >>> 0, 0);
}

function dansPlage(ip: string, base: string, longueur: number): boolean {
  const v = versEntier(ip);
  const b = versEntier(base);
  if (v === null || b === null) return false;
  const masque = longueur === 0 ? 0 : (0xffffffff << (32 - longueur)) >>> 0;
  return ((v & masque) >>> 0) === ((b & masque) >>> 0);
}

export const PLAGE_TAILNET = { base: '100.64.0.0', longueur: 10 } as const;

export type VerdictCle = { ok: boolean; absente: boolean };

export function ipCleAutorisee(ip: string, brut: string | undefined): VerdictCle {
  const entrees = (brut ?? '').split(',').map((e) => e.trim()).filter(Boolean);
  if (entrees.length === 0) return { ok: true, absente: true };
  if (dansPlage(ip, PLAGE_TAILNET.base, PLAGE_TAILNET.longueur)) return { ok: true, absente: false };
  if (!isIP(ip)) return { ok: false, absente: false };
  for (const entree of entrees) {
    const [adresse, longueur] = entree.split('/');
    if (longueur !== undefined) {
      const n = Number(longueur);
      if (isIP(adresse) === 4 && Number.isInteger(n) && n >= 0 && n <= 32 && dansPlage(ip, adresse, n)) return { ok: true, absente: false };
      continue;
    }
    if (isIP(entree) && entree.toLowerCase() === ip.toLowerCase()) return { ok: true, absente: false };
  }
  return { ok: false, absente: false };
}
