// @vitest-environment node
/**
 * Contrat (30/11) : dans les gabarits du job, une clé de Variable (`.NOM_EN_MAJUSCULES`) n'est lue qu'à l'intérieur d'un
 * `{{ with nomadVar "…" }}`. Hors d'un tel bloc, elle ne pointe sur rien et la variable n'est jamais rendue, sans erreur :
 * la clé d'instance de Builder, posée dans nomad/jobs/hub, n'arrivait pas au Hub (sonde en prod : 401 cle_instance).
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

/** Les références de clé hors de tout bloc `with nomadVar`, avec leur ligne dans le gabarit. */
export function clesHorsVariable(gabarit: string): string[] {
  const jetons = gabarit.match(/\{\{-?[\s\S]*?-?\}\}/g) ?? [];
  const pile: boolean[] = []; // vrai = bloc `with nomadVar` ; faux = autre bloc (with, if, range)
  const hors: string[] = [];
  for (const j of jetons) {
    const corps = j.replace(/^\{\{-?\s*|\s*-?\}\}$/g, '');
    if (corps.startsWith('/*')) continue;
    if (/^end\b/.test(corps)) {
      pile.pop();
      continue;
    }
    const ouvre = /^(with|if|range)\b/.test(corps);
    const dansVariable = pile.includes(true);
    if (!dansVariable) for (const m of corps.matchAll(/(?<![\w$])\.([A-Z][A-Z0-9_]+)/g)) hors.push(m[1]);
    if (ouvre) pile.push(/^with\s+nomadVar\b/.test(corps));
  }
  return hors;
}

describe('gabarits du job : une clé ne se lit que dans sa Variable', () => {
  it('deploy/hub.nomad.hcl : aucune clé lue hors d\'un bloc `with nomadVar`', () => {
    const hcl = readFileSync('deploy/hub.nomad.hcl', 'utf8');
    const gabarits = [...hcl.matchAll(/<<-?EOH\n([\s\S]*?)\n\s*EOH/g)].map((m) => m[1]);
    expect(gabarits.length).toBeGreaterThan(0);
    expect(gabarits.flatMap(clesHorsVariable)).toEqual([]);
  });
  it('le garde voit la faute (contrôle positif) et laisse passer le bon placement', () => {
    expect(clesHorsVariable('{{ with nomadVar "a" }}X={{ .CLE_A }}{{ end }}\n{{ with .CLE_B }}B={{ .Value }}{{ end }}')).toEqual(['CLE_B']);
    expect(clesHorsVariable('{{ with nomadVar "a" }}{{ with .CLE_B }}B={{ .Value }}{{ end }}{{ end }}')).toEqual([]);
    expect(clesHorsVariable('{{ with nomadVar "a" }}{{ $x := or .CLE_C.Value "d" }}{{ end }}')).toEqual([]);
  });
});
