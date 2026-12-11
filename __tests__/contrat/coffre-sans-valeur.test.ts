// @vitest-environment node
/**
 * Contrat (VER-284) : aucune route du coffre ne renvoie une valeur en liste. La liste (GET) et la pose (POST) ne lisent
 * jamais le scellé ; le SELECT de la liste exclut le scellé et l'empreinte. Seules les lectures explicites (app signée,
 * serveur) déchiffrent, et elles ne vivent dans aucun GET. Garde la classe : toute nouvelle route du coffre est lue.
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

const LECTURE_EN_CLAIR = /\b(lireClair|lireParApp|ouvrir|dechiffrer)\s*\(/;

describe('coffre : aucune valeur en liste', () => {
  const routes = fichiers(path.join(ROOT, 'app/api/coffre'));

  it('les routes du coffre existent (la garde porte sur du réel)', () => {
    expect(routes.length).toBeGreaterThanOrEqual(3);
  });

  it('aucun GET du coffre ne lit une valeur en clair', () => {
    for (const f of routes) {
      const g = corps(sansCommentaires(readFileSync(f, 'utf8')), 'GET');
      if (g !== null) expect(g, path.relative(ROOT, f)).not.toMatch(LECTURE_EN_CLAIR);
    }
  });

  it('la réponse de la pose ne porte pas de valeur', () => {
    const post = corps(lire('app/api/coffre/route.ts'), 'POST') ?? '';
    expect(post).not.toMatch(/NextResponse\.json\([^)]*valeur/);
  });

  it('le SELECT de la liste exclut le scellé et l\'empreinte', () => {
    const adaptateur = lire('lib/coffre/magasin-prisma.ts');
    const m = adaptateur.match(/const META\s*=\s*\{([^}]*)\}/);
    expect(m).not.toBeNull();
    expect(m![1]).not.toMatch(/scelle|empreinte/);
  });

  it('la liste passe par lister, qui n\'appelle aucune lecture en clair', () => {
    const service = lire('lib/coffre/service.ts');
    const l = service.slice(service.indexOf('export async function lister'));
    expect(l.slice(0, l.indexOf('\n}\n'))).not.toMatch(LECTURE_EN_CLAIR);
  });
});
