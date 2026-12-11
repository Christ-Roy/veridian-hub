/**
 * Chiffrement au repos du coffre (VER-284, docs/COFFRE.md). Primitives communes au coffre d'organisation et au coffre
 * des clés d'IA (`lib/ia/coffre.ts`, façade).
 *
 * AES-256-GCM. La clé de chiffrement est dérivée de `VAULT_ENC_KEY` (Nomad Variable `nomad/jobs/hub`) par HKDF-SHA256,
 * avec un CONTEXTE propre à l'usage : une clé d'un genre ne se déchiffre jamais avec le contexte d'un autre genre.
 * IV aléatoire de 12 octets par chiffrement, étiquette GCM vérifiée au déchiffrement.
 *
 * L'empreinte (reconnaître un doublon ou une rotation sans garder la valeur) est un HMAC-SHA256 dont la clé est dérivée
 * de `VAULT_ENC_KEY` : sans la clé maîtresse, un déroulement de la base ne permet pas de deviner une valeur.
 */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

export const GENRES = ['cle-ia', 'jeton-fournisseur', 'cle-api-app', 'autre'] as const;
export type Genre = (typeof GENRES)[number];
export const estGenre = (v: unknown): v is Genre => typeof v === 'string' && (GENRES as readonly string[]).includes(v);

/** Contexte HKDF du coffre d'organisation, par genre. Changer un genre ne rend jamais lisible un autre genre. */
export const contexteGenre = (g: Genre): string => `veridian-hub/coffre/${g}/v2`;

export class CoffreIndisponible extends Error {
  constructor() {
    super('coffre_indisponible : VAULT_ENC_KEY absente');
    this.name = 'CoffreIndisponible';
  }
}

function maitre(env: NodeJS.ProcessEnv): string {
  const m = env.VAULT_ENC_KEY?.trim();
  if (!m || m.length < 32) throw new CoffreIndisponible();
  return m;
}

/** Clé dérivée pour un contexte donné (chiffrement) ou son HMAC (empreinte). */
function cleDerivee(contexte: string, env: NodeJS.ProcessEnv, usage: 'chiffre' | 'empreinte' = 'chiffre'): Buffer {
  return Buffer.from(hkdfSync('sha256', maitre(env), Buffer.alloc(0), usage === 'chiffre' ? contexte : `${contexte}/empreinte`, 32));
}

/** `<version>.<iv>.<etiquette>.<chiffre>`, chaque partie en base64url. */
export function sceller(clair: string, contexte: string, version: string, env: NodeJS.ProcessEnv = process.env): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', cleDerivee(contexte, env), iv);
  const chiffre = Buffer.concat([c.update(clair, 'utf8'), c.final()]);
  return [version, iv.toString('base64url'), c.getAuthTag().toString('base64url'), chiffre.toString('base64url')].join('.');
}

export function ouvrir(scelle: string, contexte: string, version: string, env: NodeJS.ProcessEnv = process.env): string {
  const [v, iv, etiquette, chiffre] = scelle.split('.');
  if (v !== version || !iv || !etiquette || chiffre === undefined) throw new Error('coffre : format inconnu');
  const d = createDecipheriv('aes-256-gcm', cleDerivee(contexte, env), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(etiquette, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(chiffre, 'base64url')), d.final()]).toString('utf8');
}

/** Empreinte keyed : reconnaît une valeur sans la garder en clair. */
export function empreinte(clair: string, contexte: string, env: NodeJS.ProcessEnv = process.env): string {
  return createHmac('sha256', cleDerivee(contexte, env, 'empreinte')).update(clair, 'utf8').digest('hex');
}

/** Ce qui peut s'afficher d'une valeur : ses 4 derniers caractères. */
export function finDeCle(clair: string): string {
  return clair.length > 8 ? clair.slice(-4) : '';
}

/**
 * Retire de `texte` toute valeur de `cles`, et toute forme de clé de fournisseur reconnaissable (`sk-…`, `sk-ant-…`,
 * `sk-or-…`), même inconnue : une erreur du fournisseur peut citer la clé reçue, une trace du SDK peut recopier les en-têtes.
 */
export function masquer(texte: string, cles: readonly string[] = []): string {
  let s = texte;
  for (const c of cles) if (c && c.length >= 8) s = s.split(c).join('[clé masquée]');
  return s
    .replace(/\bsk-(?:ant-|or-|proj-)?[A-Za-z0-9_-]{16,}/g, '[clé masquée]')
    .replace(/(authorization|x-api-key)(["']?\s*[:=]\s*["']?)(bearer\s+)?[^\s"',}]{8,}/gi, '$1$2[clé masquée]');
}
