/**
 * Chiffrement DANS le Worker (VER-284, séparation de la clé et du chiffré). Enveloppe :
 * - une clé de données AES-256 NEUVE par secret ; la valeur est chiffrée avec elle (AES-GCM) ;
 * - cette clé de données est elle-même chiffrée (« enveloppée ») par la clé maîtresse, secret du Worker (AES-GCM) ;
 * - les données associées lient le tout à `org|nom` : une ligne copiée ou échangée en D1 ne se déchiffre plus.
 * Pourquoi l'enveloppe : la maîtresse peut tourner en ré-enveloppant les seules clés de données, sans relire les valeurs ;
 * et la fuite d'une clé de données ne livre qu'un secret. L'empreinte est un HMAC dont la clé est dérivée de la maîtresse
 * (HKDF, contexte séparé) : sans la maîtresse, une base volée ne permet pas de vérifier une valeur devinée.
 *
 * Format : `v3.<iv_enveloppe>.<cle_enveloppee>.<iv_valeur>.<chiffre_valeur>` (base64url).
 */
import { b64urlDepuisOctets, hexDepuisOctets, octetsDepuisB64url, octetsDepuisTexte, texteDepuisOctets } from './base64';

const VERSION = 'v3';
const TAILLE_IV = 12;

export class ScelleIllisible extends Error {
  constructor() {
    super('scelle_illisible');
    this.name = 'ScelleIllisible';
  }
}

export class MaitreInvalide extends Error {
  constructor() {
    super('maitre_invalide');
    this.name = 'MaitreInvalide';
  }
}

async function cleMaitre(maitreB64: string): Promise<Uint8Array<ArrayBuffer>> {
  const o = octetsDepuisB64url(maitreB64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
  if (o.length !== 32) throw new MaitreInvalide();
  return o;
}

async function cleAesMaitre(maitre: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', maitre, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

/** Donnée associée : lie le scellé à son organisation et à son nom. */
const associe = (org: string, nom: string, usage: 'valeur' | 'enveloppe'): Uint8Array<ArrayBuffer> => octetsDepuisTexte(`coffre-clients|${org}|${nom}|${usage}`);

/** Chiffre une valeur sous une clé de données neuve, enveloppée par la maîtresse. */
export async function sceller(valeur: string, org: string, nom: string, maitreB64: string): Promise<string> {
  const maitre = await cleMaitre(maitreB64);
  const dek = crypto.getRandomValues(new Uint8Array(32));
  const ivValeur = crypto.getRandomValues(new Uint8Array(TAILLE_IV));
  const ivEnv = crypto.getRandomValues(new Uint8Array(TAILLE_IV));
  const cleDonnees = await crypto.subtle.importKey('raw', dek, { name: 'AES-GCM' }, false, ['encrypt']);
  const chiffreValeur = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: ivValeur, additionalData: associe(org, nom, 'valeur') }, cleDonnees, octetsDepuisTexte(valeur)));
  const enveloppe = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: ivEnv, additionalData: associe(org, nom, 'enveloppe') }, await cleAesMaitre(maitre), dek));
  return [VERSION, b64urlDepuisOctets(ivEnv), b64urlDepuisOctets(enveloppe), b64urlDepuisOctets(ivValeur), b64urlDepuisOctets(chiffreValeur)].join('.');
}

/** Déchiffre. Lève ScelleIllisible pour un format inconnu, une autre maîtresse, une autre organisation ou un octet altéré. */
export async function ouvrirScelle(scelle: string, org: string, nom: string, maitreB64: string): Promise<string> {
  const p = scelle.split('.');
  if (p.length !== 5 || p[0] !== VERSION) throw new ScelleIllisible();
  try {
    const maitre = await cleMaitre(maitreB64);
    const dek = new Uint8Array(
      await crypto.subtle.decrypt({ name: 'AES-GCM', iv: octetsDepuisB64url(p[1]), additionalData: associe(org, nom, 'enveloppe') }, await cleAesMaitre(maitre), octetsDepuisB64url(p[2])),
    );
    const cleDonnees = await crypto.subtle.importKey('raw', dek, { name: 'AES-GCM' }, false, ['decrypt']);
    const clair = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: octetsDepuisB64url(p[3]), additionalData: associe(org, nom, 'valeur') }, cleDonnees, octetsDepuisB64url(p[4]));
    return texteDepuisOctets(new Uint8Array(clair));
  } catch {
    throw new ScelleIllisible();
  }
}

/** Empreinte keyed (hex) d'une valeur : permet de reconnaître une rotation à la même valeur, sans la garder. */
export async function empreinte(valeur: string, maitreB64: string): Promise<string> {
  const maitre = await cleMaitre(maitreB64);
  const base = await crypto.subtle.importKey('raw', maitre, 'HKDF', false, ['deriveKey']);
  const cle = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: octetsDepuisTexte('coffre-clients'), info: octetsDepuisTexte('empreinte') },
    base,
    { name: 'HMAC', hash: 'SHA-256', length: 256 },
    false,
    ['sign'],
  );
  return hexDepuisOctets(new Uint8Array(await crypto.subtle.sign('HMAC', cle, octetsDepuisTexte(valeur))));
}

/** Fin de valeur affichable : 4 caractères, rien pour une valeur courte. */
export function finDeValeur(valeur: string): string {
  return valeur.length > 8 ? valeur.slice(-4) : '';
}
