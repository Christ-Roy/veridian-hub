// @vitest-environment node
/**
 * CASA 6.1.1 : aucun composant tiers livré avec une vulnérabilité connue corrigée. Garde sur le verrou : semver 7.x
 * sous 7.8.6 (GHSA-rfgr-cjwv-66j6, ReDoS) ne doit plus y figurer. Le correctif vit dans pnpm-workspace.yaml (overrides).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const RACINE = join(__dirname, '..', '..', '..');

function versionsSemver(lock: string): string[] {
  return [...lock.matchAll(/^ {2}semver@(\d+\.\d+\.\d+):/gm)].map((m) => m[1]);
}

describe('verrou : semver (CASA 6.1.1)', () => {
  it('aucune branche 7.x sous 7.8.6 dans pnpm-lock.yaml', () => {
    const lock = readFileSync(join(RACINE, 'pnpm-lock.yaml'), 'utf8');
    const sousCorrectif = versionsSemver(lock).filter((v) => {
      const [maj, min, cor] = v.split('.').map(Number);
      return maj === 7 && (min < 8 || (min === 8 && cor < 6));
    });
    expect(sousCorrectif).toEqual([]);
  });

  it('l\'override de sécurité est dans pnpm-workspace.yaml, là où Dependabot le lit', () => {
    const ws = readFileSync(join(RACINE, 'pnpm-workspace.yaml'), 'utf8');
    expect(ws).toContain("'semver@>=7.0.0 <7.8.6': '7.8.6'");
  });
});
