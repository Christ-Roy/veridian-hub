// @vitest-environment node
/**
 * Contrat (chasse sécu, 30/11) : l'identifiant d'une session IA est la clé de la seconde porte de l'atelier
 * (`lib/ia/atelier-appel.ts`). Il ne s'écrit jamais en clair dans un journal (Loki) ni dans un payload d'audit :
 * seulement son empreinte (`empreinteSession`). Garde la classe, pas seulement les cinq lignes corrigées.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { empreinteSession } from '@/lib/ia/empreinte-session';

const RACINES = ['app/api/ia', 'lib/ia', 'lib/mcp', 'app/api/mcp'];
const fichiers = (d: string): string[] =>
  readdirSync(d).flatMap((n) => {
    const p = path.join(d, n);
    return statSync(p).isDirectory() ? fichiers(p) : /\.(ts|tsx|mjs)$/.test(n) ? [p] : [];
  });

/** Une clé `session`/`session_id`/`sessionId` dont la valeur est un identifiant brut, dans un journal ou un audit. */
const BRUT = /\bsession(?:_id|Id)?\s*:\s*(?!empreinteSession\()[\w.?]*(?:sessionId|session\.id|session_id)\b/;
const SORTIE = /console\.(?:log|warn|error|info)|writeAuditLog|payload\s*:|journal\(/;

export function fuites(source: string): number[] {
  const lignes = source.split('\n');
  const vues: number[] = [];
  lignes.forEach((l, i) => {
    if (!BRUT.test(l)) return;
    if (SORTIE.test(l)) return void vues.push(i + 1);
    // Une instruction à elle (appel à l'atelier, au fil de l'app) : l'identifiant y est voulu.
    if (/^\s*(?:return|const|let|await|[\w.]+\s*:\s*\()/.test(l)) return;
    // Sinon, l'instruction qui l'englobe, en remontant jusqu'à la fin de la précédente (8 lignes au plus).
    for (let j = i - 1; j >= Math.max(0, i - 8); j--) {
      if (SORTIE.test(lignes[j])) return void vues.push(i + 1);
      if (/;\s*$/.test(lignes[j])) return;
    }
  });
  return vues;
}

describe('session IA jamais en clair', () => {
  it('aucun journal ni audit des routes IA et MCP ne porte un identifiant de session brut', () => {
    const trouvees = RACINES.flatMap((r) => fichiers(r).flatMap((f) => fuites(readFileSync(f, 'utf8')).map((n) => `${f}:${n}`)));
    expect(trouvees).toEqual([]);
  });
  it('le garde voit une fuite (contrôle positif) et laisse passer l\'empreinte', () => {
    expect(fuites("console.log(JSON.stringify({ tag: 'x', session: a.t.sessionId }));")).toEqual([1]);
    expect(fuites("await writeAuditLog(db, {\n  action: 'x',\n  payload: { session: session.id },\n});")).toEqual([3]);
    expect(fuites("console.log(JSON.stringify({ session: empreinteSession(a.t.sessionId) }));")).toEqual([]);
    expect(fuites("console.log(JSON.stringify({\n  tag: '[ia][outil]',\n  nom: d.nom,\n  session: a.t.sessionId,\n}));")).toEqual([4]);
    // Un appel fonctionnel juste après un journal : l'identifiant y est voulu, pas une fuite.
    expect(fuites("console.log(JSON.stringify({ tag: 'x' }));\nconst r = await appelerAtelier('/tour', { sessionId: session.id });")).toEqual([]);
  });
  it('empreinte stable, courte, sans l\'identifiant', () => {
    const id = '3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
    expect(empreinteSession(id)).toBe(empreinteSession(id));
    expect(empreinteSession(id)).toMatch(/^s_[0-9a-f]{12}$/);
    expect(empreinteSession(id)).not.toContain(id.slice(0, 8));
    expect(empreinteSession(null)).toBeNull();
  });
});
