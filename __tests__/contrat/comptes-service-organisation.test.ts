/**
 * Contrat (docs/CONTRAT-CLI.md §6) : un compte de service d'organisation ne voit jamais un espace hors de la sienne, et seul
 * l'administrateur de plateforme crée ou liste les comptes plateforme. Garde statique sur le code, sans commentaires.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { sansCommentaires } from './source';

const RACINE = join(__dirname, '..', '..');
const lire = (rel: string) => sansCommentaires(readFileSync(join(RACINE, rel), 'utf8'));

describe('comptes de service : isolation par organisation', () => {
  const route = lire('app/api/organisations/comptes-service/route.ts');
  const revoc = lire('app/api/organisations/comptes-service/[id]/route.ts');

  it('la liste d\'une organisation passe par la garde d\'organisation avant tout accès', () => {
    const i = route.indexOf('gardeOrganisation(base, tenant.data)');
    const l = route.indexOf('listerComptes(prisma, tenant.data)');
    expect(i).toBeGreaterThan(-1);
    expect(l).toBeGreaterThan(i);
  });

  it('la liste et la création de comptes plateforme exigent l\'administrateur de plateforme', () => {
    expect(route).toContain('gardePlateforme(base)');
    expect(route.indexOf('gardePlateforme(base)')).toBeLessThan(route.indexOf('listerComptes(prisma, null)'));
  });

  it('la révocation d\'un compte d\'organisation ne cible que son organisation', () => {
    expect(revoc).toContain('gardeOrganisation(base, t.data)');
    expect(revoc).toMatch(/revoquerCompte\(prisma, \{ id, tenantId, acteur: base\.moi \}\)/);
  });

  it('le secret n\'est jamais journalisé ni renvoyé par la liste', () => {
    const service = lire('lib/mcp/comptes-service.ts');
    expect(service).not.toMatch(/console\.(log|error|warn)\([^)]*secret/i);
    const debut = service.indexOf('export async function listerComptes');
    const fin = service.indexOf('export async function echangerClientCredentials');
    expect(debut).toBeGreaterThan(-1);
    expect(service.slice(debut, fin)).not.toContain('secretHash');
  });
});
