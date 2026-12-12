// @vitest-environment node
/**
 * Contrat (VER-284, décision A) : le jeton de sujet `hub` ne sort jamais d'une route. Il est émis par du code serveur du Hub
 * (lib/coffre/secrets.ts), et aucun fichier sous app/ ne l'émet ni ne l'importe. Une route qui le rendrait à un tiers
 * donnerait à ce tiers les droits de la plateforme.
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

const INTERDITS = [
  /\bjetonHubPour\s*\(/,
  /\bkind\s*:\s*['"]hub['"]/,
  /\bveridian_sujet\s*:\s*['"]hub['"]/,
  /\bsecretsHubParDefaut\s*\(/,
];

describe('coffre : le jeton hub ne sort jamais d\'une route', () => {
  it('aucun fichier sous app/ n\'émet ni n\'importe de jeton hub', () => {
    const fautifs: string[] = [];
    for (const f of fichiers(path.join(ROOT, 'app'))) {
      const src = sansCommentaires(readFileSync(f, 'utf8'));
      if (INTERDITS.some((re) => re.test(src))) fautifs.push(path.relative(ROOT, f));
    }
    expect(fautifs).toEqual([]);
  });

  it('la seule émission du jeton hub est le code de lib/coffre (jeton-coffre.ts)', () => {
    const src = sansCommentaires(readFileSync(path.join(ROOT, 'lib/coffre/jeton-coffre.ts'), 'utf8'));
    expect(src).toMatch(/kind === 'hub'/);
  });
});
