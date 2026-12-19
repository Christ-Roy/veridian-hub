/**
 * Jetons OAuth chiffrés au repos (VER-290, préalable CASA du mail natif VER-289 ; docs/JETONS-AU-REPOS.md). Module UNIQUE, lu par le Hub
 * (lib/auth/jetons-comptes.ts, route d'administration) et par la tâche hub-oidc (adaptateur.mjs) : une règle, une source.
 *
 * Trousseau : Variable Nomad `JETONS_CLES` (nomad/jobs/hub), `<id>:<clé>[,<id>:<clé>…]`, chaque clé = 32 octets en base64url.
 * La PREMIÈRE clé chiffre ; toutes déchiffrent. Rotation : poser une clé neuve EN TÊTE, redémarrage roulant, `hub jetons tourner`
 * (tout est rechiffré sous la neuve, les empreintes recalculées), puis retirer l'ancienne. Aucune autre clé n'est réutilisée :
 * deux sous-clés HKDF par clé (chiffrement, empreinte), aucune variable existante.
 *
 *   scellé    : `j1.<id>.<iv>.<chiffré||étiquette>` (base64url), AES-256-GCM, IV de 12 octets, DONNÉES ASSOCIÉES = le contexte
 *               (table, ligne, colonne) : un scellé copié sur une autre ligne ne s'ouvre plus.
 *   empreinte : `h1.<id>.<hmac-sha256 hex>` d'un identifiant porteur (jeton opaque d'oidc-provider) : la base ne garde jamais le
 *               jeton lui-même, la recherche se fait sur l'empreinte de chaque clé du trousseau.
 */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

export const PREFIXE_SCELLE = 'j1.';
export const PREFIXE_EMPREINTE = 'h1.';
const ID = /^[a-z0-9]{1,12}$/;

export class TrousseauAbsent extends Error {
  constructor(message = 'JETONS_CLES absente ou invalide : aucun jeton ne se chiffre ni ne se lit') {
    super(message);
    this.name = 'TrousseauAbsent';
  }
}

const sousCle = (cle, info) => Buffer.from(hkdfSync('sha256', cle, Buffer.alloc(0), info, 32));

/**
 * @typedef {{ id: string, aes: Buffer, mac: Buffer }} CleJetons
 * @typedef {{ active: CleJetons, cles: CleJetons[] }} Trousseau
 */

/** Lit le trousseau ; lève `TrousseauAbsent` sur toute forme douteuse (jamais un chiffrement avec une clé faible). @returns {Trousseau} */
export function lireTrousseau(brut) {
  const morceaux = String(brut ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!morceaux.length) throw new TrousseauAbsent();
  const cles = morceaux.map((m) => {
    const [id, b64, ...reste] = m.split(':');
    const cle = Buffer.from(b64 ?? '', 'base64url');
    if (reste.length || !ID.test(id ?? '') || cle.length !== 32) throw new TrousseauAbsent('JETONS_CLES : chaque entrée doit être <id>:<32 octets base64url>');
    return { id, aes: sousCle(cle, 'veridian-jetons/aes/v1'), mac: sousCle(cle, 'veridian-jetons/empreinte/v1') };
  });
  if (new Set(cles.map((c) => c.id)).size !== cles.length) throw new TrousseauAbsent('JETONS_CLES : identifiant de clé en double');
  return { active: cles[0], cles };
}

/** Le trousseau de l'environnement, ou null s'il n'est pas posé (l'appelant décide : refus net en prod). */
export function trousseauDe(env = process.env) {
  return env.JETONS_CLES ? lireTrousseau(env.JETONS_CLES) : null;
}

/** Une clé neuve, à poser dans la Variable (jamais affichée par un outil : `hub jetons cle-neuve` l'écrit directement). */
export const cleNeuve = (id) => `${id}:${randomBytes(32).toString('base64url')}`;

export const estScelle = (v) => typeof v === 'string' && v.startsWith(PREFIXE_SCELLE);
export const estEmpreinte = (v) => typeof v === 'string' && v.startsWith(PREFIXE_EMPREINTE);
/** Identifiant de la clé d'un scellé ou d'une empreinte, ou null. */
export const cleDe = (v) => (estScelle(v) || estEmpreinte(v) ? v.split('.')[1] ?? null : null);

/** @param {Trousseau} t */
export function sceller(t, clair, contexte) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', t.active.aes, iv);
  c.setAAD(Buffer.from(contexte, 'utf8'));
  const corps = Buffer.concat([c.update(String(clair), 'utf8'), c.final(), c.getAuthTag()]);
  return `${PREFIXE_SCELLE}${t.active.id}.${iv.toString('base64url')}.${corps.toString('base64url')}`;
}

/** Le clair, ou une exception (clé inconnue du trousseau, contexte différent, octet altéré). @param {Trousseau} t */
export function ouvrir(t, scelle, contexte) {
  const [v, id, iv64, corps64, ...reste] = String(scelle).split('.');
  if (`${v}.` !== PREFIXE_SCELLE || reste.length || !iv64 || !corps64) throw new Error('jetons : scellé mal formé');
  const cle = t.cles.find((c) => c.id === id);
  if (!cle) throw new Error(`jetons : clé ${id} absente du trousseau`);
  const iv = Buffer.from(iv64, 'base64url');
  const corps = Buffer.from(corps64, 'base64url');
  if (iv.length !== 12 || corps.length < 17) throw new Error('jetons : scellé mal formé');
  const d = createDecipheriv('aes-256-gcm', cle.aes, iv);
  d.setAAD(Buffer.from(contexte, 'utf8'));
  d.setAuthTag(corps.subarray(corps.length - 16));
  return Buffer.concat([d.update(corps.subarray(0, corps.length - 16)), d.final()]).toString('utf8');
}

const hmac = (cle, valeur, contexte) => `${PREFIXE_EMPREINTE}${cle.id}.${createHmac('sha256', cle.mac).update(`${contexte}\0${valeur}`).digest('hex')}`;
/** Empreinte sous la clé active (écriture). @param {Trousseau} t */
export const empreinte = (t, valeur, contexte) => hmac(t.active, valeur, contexte);
/** Empreintes sous chaque clé du trousseau (lecture pendant une rotation). @param {Trousseau} t */
export const empreintes = (t, valeur, contexte) => t.cles.map((c) => hmac(c, valeur, contexte));
