/**
 * Clés de la tâche hub-oidc, toutes dérivées d'AUTH_SECRET (docs/OIDC-FOURNISSEUR.md, « Clés ») : aucune variable nouvelle.
 *
 *   K(info) = HKDF-SHA256(AUTH_SECRET en UTF-8, sel vide, info, 32 octets)
 *   - `veridian-oidc-interne` : signature de l'interface interne (HMAC-SHA256), dans les deux sens.
 *   - `veridian-oidc-clients` : chiffrement au repos des secrets des clients (AES-256-GCM).
 *   - `veridian-oidc-cookies` : clés des cookies signés d'oidc-provider.
 *
 * Changer AUTH_SECRET coupe les sessions OIDC et rend illisibles les secrets des clients (à réémettre) : conséquence assumée.
 */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

export const INFO_INTERNE = 'veridian-oidc-interne';
export const INFO_CLIENTS = 'veridian-oidc-clients';
export const INFO_COOKIES = 'veridian-oidc-cookies';
/** Écart toléré entre l'horodatage signé et l'horloge locale. */
export const FENETRE_MS = 60_000;

export function deriver(secret, info) {
  if (typeof secret !== 'string' || secret.length < 16) throw new Error('AUTH_SECRET absent ou trop court : la tâche hub-oidc ne démarre pas');
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.alloc(0), info, 32));
}

/** En-têtes de l'interface interne pour `corps` (la chaîne exacte envoyée). */
export function signer(cle, corps, maintenant = Date.now()) {
  const ts = String(Math.trunc(maintenant));
  const sig = createHmac('sha256', cle).update(`${ts}.${corps}`).digest('hex');
  return { 'x-oidc-interne-ts': ts, 'x-oidc-interne-sig': sig };
}

/** Vrai seulement si l'horodatage est un entier dans la fenêtre et que la signature est celle de `corps`. */
export function verifier(cle, corps, ts, sig, maintenant = Date.now()) {
  if (typeof ts !== 'string' || !/^\d{1,16}$/.test(ts) || typeof sig !== 'string' || !/^[0-9a-f]{64}$/.test(sig)) return false;
  if (Math.abs(maintenant - Number(ts)) > FENETRE_MS) return false;
  const attendue = createHmac('sha256', cle).update(`${ts}.${corps}`).digest();
  return timingSafeEqual(attendue, Buffer.from(sig, 'hex'));
}

/**
 * Format du secret chiffré d'un client (colonne `hub_app.oidc_clients.secret_chiffre`), écrit par le Hub (lib/oidc) et lu ici :
 *
 *   base64url(iv, 12 octets) + "." + base64url(chiffré || tag GCM de 16 octets)
 *
 * AES-256-GCM, clé K(`veridian-oidc-clients`), sans données associées. Toute autre forme est illisible (client refusé).
 */
export function chiffrerSecret(cle, clair) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', cle, iv);
  const corps = Buffer.concat([c.update(clair, 'utf8'), c.final(), c.getAuthTag()]);
  return `${iv.toString('base64url')}.${corps.toString('base64url')}`;
}

/** Le secret en clair, ou null si le chiffré est mal formé ou falsifié. */
export function dechiffrerSecret(cle, chiffre) {
  try {
    const m = /^([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{23,})$/.exec(chiffre ?? '');
    if (!m) return null;
    const iv = Buffer.from(m[1], 'base64url');
    const tout = Buffer.from(m[2], 'base64url');
    if (iv.length !== 12 || tout.length < 17) return null;
    const d = createDecipheriv('aes-256-gcm', cle, iv);
    d.setAuthTag(tout.subarray(tout.length - 16));
    return Buffer.concat([d.update(tout.subarray(0, tout.length - 16)), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** Les clés de cookies d'oidc-provider (keygrip) : une seule, dérivée. */
export function clesCookies(secret) {
  return [deriver(secret, INFO_COOKIES).toString('base64url')];
}

/**
 * La clé de signature des jetons d'identité : MCP_SIGNING_JWK (JWK EC P-256 privée avec kid, en JSON ou en base64, même forme
 * que lib/mcp/identite.ts). Même kid que le JWKS publié par le Hub.
 */
export function cleSignature(brut) {
  if (!brut) throw new Error('MCP_SIGNING_JWK absente : la tâche hub-oidc ne démarre pas');
  const texte = brut.trim().startsWith('{') ? brut : Buffer.from(brut, 'base64').toString('utf8');
  const jwk = JSON.parse(texte);
  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || !jwk.d || !jwk.kid) throw new Error('MCP_SIGNING_JWK : JWK EC P-256 privée avec kid attendue');
  return { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d, kid: jwk.kid, alg: 'ES256', use: 'sig' };
}
