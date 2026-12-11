// @vitest-environment node
/**
 * Contrat (VER-284, stockage interchangeable) : aucun fichier de lib/coffre/ hors `magasin*.ts` n'importe Prisma
 * (`@prisma/client` ni `@/lib/prisma`). Le service et les routes ne dépendent que des ports de `magasin.ts`.
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { sansCommentaires } from './source';

const DOSSIER = path.resolve(__dirname, '../../lib/coffre');
const PRISMA = /from\s+['"](@prisma\/client|@\/lib\/prisma)['"]|import\(\s*['"](@prisma\/client|@\/lib\/prisma)['"]\s*\)|require\(\s*['"](@prisma\/client|@\/lib\/prisma)['"]\s*\)/;

/** Les fichiers à contrôler : tout lib/coffre/*.ts sauf les adaptateurs `magasin*.ts`. */
export const fichiersSousGarde = (): string[] =>
  readdirSync(DOSSIER)
    .filter((n) => n.endsWith('.ts') && !n.startsWith('magasin'))
    .map((n) => path.join(DOSSIER, n));

export const important = (src: string): boolean => PRISMA.test(sansCommentaires(src));

describe('coffre : stockage interchangeable', () => {
  it('la garde porte sur de vrais fichiers', () => {
    expect(fichiersSousGarde().length).toBeGreaterThanOrEqual(3);
  });

  it('aucun fichier de lib/coffre/ hors magasin*.ts n\'importe Prisma', () => {
    for (const f of fichiersSousGarde()) {
      expect(important(readFileSync(f, 'utf8')), path.basename(f)).toBe(false);
    }
  });

  it('les adaptateurs Prisma restent la seule porte (magasin-prisma.ts importe Prisma, magasin.ts non)', () => {
    expect(important(readFileSync(path.join(DOSSIER, 'magasin-prisma.ts'), 'utf8'))).toBe(true);
    expect(important(readFileSync(path.join(DOSSIER, 'magasin.ts'), 'utf8'))).toBe(false);
  });
});
