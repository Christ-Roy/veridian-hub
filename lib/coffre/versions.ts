/**
 * Secret « versionné » au Worker (VER-284). Pour les colonnes que le code compare avant d'écrire (`WHERE acces_chiffre = <lu>`) : la
 * colonne ne porte plus le secret mais une MARQUE `coffre:<version>`, et le secret vit au Worker sous `<base>-<version>`. Chaque
 * écriture crée une version neuve ; la comparaison de colonne reste donc le seul arbitre d'une course (le perdant n'écrase rien, il
 * retire sa propre version). Le Worker absent (`coffre_indisponible`) : la colonne garde le secret chiffré comme avant (`[coffre][legacy]`).
 * Aucune valeur n'est journalisée.
 */
import { createHash, randomBytes } from 'node:crypto';

import { coffreIndisponible, lireAvecRepli } from './bascule';
import type { SecretsHub } from './secrets';

export const MARQUE = 'coffre:';
/** Version posée par le migrateur : déterministe, pour qu'une seconde passe retrouve ce qu'elle a écrit. */
export const VERSION_MIGREE = 'm0';

export type Emplacement = { table: string; organisation: string; base: string; genre: string };

/** Empreinte sans donnée personnelle pour un nom de secret. */
export const empreinte = (...parts: string[]): string => createHash('sha256').update(parts.join('\0')).digest('hex').slice(0, 32);

export const estMarque = (colonne: string | null | undefined): colonne is string => !!colonne && colonne.startsWith(MARQUE);
export const marque = (version: string): string => `${MARQUE}${version}`;
const versionDe = (colonne: string): string => colonne.slice(MARQUE.length);
export const nomVersion = (e: Pick<Emplacement, 'base'>, version: string): string => `${e.base}-${version}`;

/**
 * Pose une valeur (un objet, rangé en JSON au Worker). Rend la marque d'une version neuve, ou `null` si le Worker est absent
 * (`coffre_indisponible`) : l'appelant écrit alors ses colonnes chiffrées comme avant. Toute autre erreur remonte.
 */
export async function sceller(secrets: SecretsHub, e: Emplacement, valeur: object): Promise<string | null> {
  const version = randomBytes(9).toString('hex');
  try {
    await secrets.ecrire(e.organisation, nomVersion(e, version), e.genre, JSON.stringify(valeur));
    return marque(version);
  } catch (err) {
    if (!coffreIndisponible(err)) throw err;
    console.warn(JSON.stringify({ tag: '[coffre][legacy]', table: e.table, msg: 'Worker indisponible : écrit dans la colonne chiffrée' }));
    return null;
  }
}

/**
 * Lit ce que la colonne désigne. Une marque : le Worker seul (rien d'autre n'a la valeur ; son absence ou un refus remonte).
 * Sinon : le Worker (version migrée), puis `legacy` (les colonnes chiffrées), avec repli journalisé.
 */
export async function ouvrir<T extends object>(secrets: SecretsHub, e: Emplacement, colonne: string | null | undefined, legacy: () => T | null): Promise<T | null> {
  if (estMarque(colonne)) {
    const v = await secrets.lire(e.organisation, nomVersion(e, versionDe(colonne)));
    return v === null ? null : (JSON.parse(v) as T);
  }
  const v = await lireAvecRepli({
    table: e.table,
    worker: () => secrets.lire(e.organisation, nomVersion(e, VERSION_MIGREE)),
    legacy: () => {
      const l = legacy();
      return l === null ? null : JSON.stringify(l);
    },
  });
  return v === null ? null : (JSON.parse(v) as T);
}

/** Retire la version qu'une colonne désignait (remplacée, coupée, perdue dans une course). Au mieux : un échec ne casse rien, la version reste sans lien. */
export async function oublier(secrets: SecretsHub, e: Emplacement, colonne: string | null | undefined): Promise<void> {
  if (!estMarque(colonne) || !secrets.supprimer) return;
  try {
    await secrets.supprimer(e.organisation, nomVersion(e, versionDe(colonne)));
  } catch {
    console.warn(JSON.stringify({ tag: '[coffre][orphelin]', table: e.table, msg: 'version non retirée du Worker' }));
  }
}
