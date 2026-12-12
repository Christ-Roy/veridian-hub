/**
 * Secret « versionné » au Worker (VER-284). Pour les colonnes que le code compare avant d'écrire (`WHERE acces_chiffre = <lu>`) : la
 * colonne ne porte qu'une MARQUE `coffre:<version>`, et le secret vit au Worker sous `<base>-<version>`. Chaque écriture crée une
 * version neuve ; la comparaison de colonne reste donc le seul arbitre d'une course (le perdant n'écrase rien, il retire sa propre
 * version). Depuis le retrait du repli (12/12) : aucune valeur n'est écrite dans une colonne, et un Worker absent (`coffre_indisponible`)
 * remonte tel quel. Aucune valeur n'est journalisée.
 */
import { createHash, randomBytes } from 'node:crypto';

import { coffreIndisponible } from './bascule';
import type { SecretsHub } from './secrets';

export const MARQUE = 'coffre:';
/** Version posée par le migrateur (12/12) : déterministe, pour qu'une lecture retrouve la version migrée. */
export const VERSION_MIGREE = 'm0';

export type Emplacement = { table: string; organisation: string; base: string; genre: string };

/** Empreinte sans donnée personnelle pour un nom de secret. */
export const empreinte = (...parts: string[]): string => createHash('sha256').update(parts.join('\0')).digest('hex').slice(0, 32);

export const estMarque = (colonne: string | null | undefined): colonne is string => !!colonne && colonne.startsWith(MARQUE);
export const marque = (version: string): string => `${MARQUE}${version}`;
const versionDe = (colonne: string): string => colonne.slice(MARQUE.length);
export const nomVersion = (e: Pick<Emplacement, 'base'>, version: string): string => `${e.base}-${version}`;

/**
 * Pose une valeur (un objet, rangé en JSON au Worker) et rend la marque de la version neuve. Un Worker absent ou muet lève
 * `coffre_indisponible` : rien n'est écrit ailleurs.
 */
export async function sceller(secrets: SecretsHub, e: Emplacement, valeur: object): Promise<string> {
  const version = randomBytes(9).toString('hex');
  await secrets.ecrire(e.organisation, nomVersion(e, version), e.genre, JSON.stringify(valeur));
  return marque(version);
}

/**
 * Lit ce que la colonne désigne. Vide : rien (null). Une marque : le Worker, sans repli ; son absence ou un refus remonte.
 * Une valeur qui n'est pas une marque est une colonne d'avant le 12/12 non migrée : elle lève, jamais un faux « rien ».
 */
export async function ouvrir<T extends object>(secrets: SecretsHub, e: Emplacement, colonne: string | null | undefined): Promise<T | null> {
  if (!colonne) return null;
  if (!estMarque(colonne)) throw new Error(`${e.table} : colonne non migrée au coffre`);
  const v = await secrets.lire(e.organisation, nomVersion(e, versionDe(colonne)));
  return v === null ? null : (JSON.parse(v) as T);
}

/** Retire la version qu'une colonne désignait (remplacée, coupée, perdue dans une course). Au mieux : un échec ne casse rien, la version reste sans lien. */
export async function oublier(secrets: SecretsHub, e: Emplacement, colonne: string | null | undefined): Promise<void> {
  if (!estMarque(colonne) || !secrets.supprimer) return;
  try {
    await secrets.supprimer(e.organisation, nomVersion(e, versionDe(colonne)));
  } catch (err) {
    if (coffreIndisponible(err)) console.warn(JSON.stringify({ tag: '[coffre][orphelin]', table: e.table, msg: 'version non retirée du Worker (indisponible)' }));
    else console.warn(JSON.stringify({ tag: '[coffre][orphelin]', table: e.table, msg: 'version non retirée du Worker' }));
  }
}
