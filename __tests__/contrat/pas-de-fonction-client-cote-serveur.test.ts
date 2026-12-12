// @vitest-environment node
/**
 * Un fichier serveur de app/ (sans 'use client') n'importe d'un fichier 'use client' que des COMPOSANTS (PascalCase) ou des types.
 * Pourquoi (12/12, Robert) : /dashboard/ia tombait en « Une erreur est survenue » en prod ; la page serveur appelait
 * `ongletDepuisUrl()` déclarée dans OngletsIa.tsx ('use client'), ce que Next refuse à l'exécution seulement : build, types et
 * tests unitaires étaient verts. Une fonction, une constante ou un hook d'un fichier client n'existe pas côté serveur.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const RACINE = resolve(__dirname, '../..');

function fichiers(dossier: string): string[] {
  return readdirSync(dossier).flatMap((n) => {
    const p = join(dossier, n);
    return statSync(p).isDirectory() ? fichiers(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

const estClient = (src: string) => /^\s*(\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*\s*['"]use client['"]/.test(src);

function resoudre(depuis: string, chemin: string): string | null {
  const base = chemin.startsWith('@/') ? join(RACINE, chemin.slice(2)) : chemin.startsWith('.') ? resolve(dirname(depuis), chemin) : null;
  if (!base) return null;
  for (const c of [base, `${base}.tsx`, `${base}.ts`, join(base, 'index.tsx'), join(base, 'index.ts')]) if (existsSync(c) && statSync(c).isFile()) return c;
  return null;
}

/** Noms de VALEURS importés (les `type` exclus). */
function valeursImportees(src: string): { noms: string[]; chemin: string }[] {
  const out: { noms: string[]; chemin: string }[] = [];
  for (const m of src.matchAll(/^import\s+(?!type\s)([^;]*?)\s+from\s+['"]([^'"]+)['"]/gm)) {
    const clause = m[1];
    const noms: string[] = [];
    const defaut = /^([A-Za-z_$][\w$]*)\s*(,|$)/.exec(clause.trim());
    if (defaut) noms.push(defaut[1]);
    const accolades = /\{([^}]*)\}/.exec(clause);
    if (accolades) {
      for (const brut of accolades[1].split(',')) {
        const n = brut.trim();
        if (!n || n.startsWith('type ')) continue;
        noms.push(n.split(/\s+as\s+/)[0].trim());
      }
    }
    out.push({ noms, chemin: m[2] });
  }
  return out;
}

describe('contrat : un fichier serveur n\'appelle rien d\'un fichier client', () => {
  it('app/ : depuis un fichier \'use client\', seulement des composants (PascalCase) ou des types', () => {
    const fautes: string[] = [];
    for (const f of fichiers(join(RACINE, 'app'))) {
      const src = readFileSync(f, 'utf8');
      if (estClient(src)) continue;
      for (const { noms, chemin } of valeursImportees(src)) {
        const cible = resoudre(f, chemin);
        if (!cible || !estClient(readFileSync(cible, 'utf8'))) continue;
        for (const n of noms) if (!/^[A-Z]/.test(n)) fautes.push(`${f.slice(RACINE.length + 1)} importe « ${n} » de ${chemin} ('use client')`);
      }
    }
    expect(fautes).toEqual([]);
  });

  it('épreuve : l\'ancienne page de /dashboard/ia aurait été refusée', () => {
    const ancienne = `import { OngletsIa, ongletDepuisUrl } from './OngletsIa';`;
    expect(valeursImportees(ancienne)).toEqual([{ noms: ['OngletsIa', 'ongletDepuisUrl'], chemin: './OngletsIa' }]);
    expect(estClient(`'use client';\n// x\nexport function f() {}`)).toBe(true);
    expect(estClient(`// un commentaire\n'use client';`)).toBe(true);
    expect(estClient(`import x from 'y';`)).toBe(false);
  });
});
