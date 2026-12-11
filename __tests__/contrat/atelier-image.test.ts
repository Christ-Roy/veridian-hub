/**
 * Garde (30/11) : tout module que l'atelier importe en relatif part dans l'image. Le 30/11, outils-app.mjs, nouveau, manquait à la
 * liste écrite à la main du Dockerfile : les deux ateliers fixes plantaient au démarrage (ERR_MODULE_NOT_FOUND), déploiement en échec.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const dockerfile = readFileSync('Dockerfile', 'utf8');
/** Les fichiers d'atelier copiés dans /opt/atelier, motifs compris. */
const copies = Array.from(dockerfile.matchAll(/^COPY\s+(.+?)\s+\/opt\/atelier\/\s*$/gm)).flatMap((m) => m[1].split(/\s+/));
const copie = (f: string) => copies.some((c) => c === f || (c.endsWith('*.mjs') && path.dirname(c) === path.dirname(f) && f.endsWith('.mjs')));

describe('image de l\'atelier', () => {
  it('chaque import relatif d\'un module de l\'atelier existe et est copié dans /opt/atelier', () => {
    const manquants: string[] = [];
    for (const m of ['atelier/serveur.mjs', 'atelier/proxy.mjs', 'atelier/regles.mjs', 'atelier/outils-app.mjs']) {
      if (!existsSync(m)) continue;
      for (const [, rel] of readFileSync(m, 'utf8').matchAll(/from\s+'(\.\/[^']+)'/g)) {
        const cible = path.posix.join('atelier', rel.slice(2));
        if (!existsSync(cible) || !copie(cible)) manquants.push(`${m} → ${cible}`);
      }
      if (!copie(m)) manquants.push(`${m} (lui-même)`);
    }
    expect(manquants).toEqual([]);
  });
});
