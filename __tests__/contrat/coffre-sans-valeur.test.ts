// @vitest-environment node
/**
 * Contrat (VER-284) : aucune route du coffre ne renvoie une valeur en liste. La liste (GET) du Hub passe par le Worker,
 * dont le SELECT de liste exclut le scellé et l'empreinte ; la pose ne renvoie que les métadonnées ; seules les lectures
 * explicites (jeton d'app, Worker) déchiffrent, et elles ne vivent dans aucun GET du Hub.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { sansCommentaires } from './source';

const ROOT = path.resolve(__dirname, '../..');
const fichiers = (d: string): string[] =>
  readdirSync(d).flatMap((n) => {
    const p = path.join(d, n);
    return statSync(p).isDirectory() ? fichiers(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
const lire = (rel: string) => sansCommentaires(readFileSync(path.join(ROOT, rel), 'utf8'));

/** Le corps d'une fonction exportée (de son `export` au prochain `export`, ou la fin du fichier). */
function corps(src: string, nom: string): string | null {
  const i = src.indexOf(`export async function ${nom}`);
  if (i < 0) return null;
  const suite = src.slice(i + 1).search(/\bexport\s/);
  return suite < 0 ? src.slice(i) : src.slice(i, i + 1 + suite);
}

const LECTURE_EN_CLAIR = /\b(lireValeur|lireClair|lireParApp|ouvrirScelle|ouvrir|dechiffrer|valeur)\s*\(/;

describe('coffre : aucune valeur en liste', () => {
  const routes = fichiers(path.join(ROOT, 'app/api/coffre'));

  it('les routes du coffre existent (la garde porte sur du réel)', () => {
    expect(routes.length).toBeGreaterThanOrEqual(4);
  });

  it('aucun GET du Hub sur le coffre ne lit une valeur en clair', () => {
    for (const f of routes) {
      const g = corps(sansCommentaires(readFileSync(f, 'utf8')), 'GET');
      if (g !== null) expect(g, path.relative(ROOT, f)).not.toMatch(LECTURE_EN_CLAIR);
    }
  });

  it('la pose du Hub ne renvoie pas de valeur', () => {
    const post = corps(lire('app/api/coffre/route.ts'), 'POST') ?? '';
    expect(post).not.toMatch(/NextResponse\.json\([^)]*valeur/);
  });

  it('le SELECT de liste du Worker exclut le scellé et l\'empreinte', () => {
    const donnees = lire('workers/coffre-clients/src/donnees.ts');
    const m = donnees.match(/const META\s*=\s*'([^']*)'/);
    expect(m).not.toBeNull();
    expect(m![1]).not.toMatch(/scelle|empreinte/);
    const liste = donnees.slice(donnees.indexOf('export async function listerMeta'));
    expect(liste.slice(0, liste.indexOf('\n}\n'))).not.toMatch(/SELECT \*/);
  });

  it('la liste du Worker (GET /secrets) ne lit aucune valeur', () => {
    const gerer = lire('workers/coffre-clients/src/gerer.ts');
    const l = gerer.slice(gerer.indexOf('async function lister('));
    expect(l.slice(0, l.indexOf('\n}\n'))).not.toMatch(LECTURE_EN_CLAIR);
  });

  it('le client Hub du Worker ne mappe aucun scellé ni empreinte dans une liste', () => {
    const client = lire('lib/coffre/magasin-cloudflare.ts');
    const l = client.slice(client.indexOf('async lister('));
    expect(l.slice(0, l.indexOf('\n    },'))).not.toMatch(/scelle|empreinte/);
  });
});
