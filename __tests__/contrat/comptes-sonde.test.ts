/**
 * Contrat (docs/CONTRAT-CLI.md, « Comptes de sonde ») : une sonde n'a jamais une adresse hors `sonde-…@test.veridian.site`, et la portée
 * `sonde` n'existe que pour un compte PLATEFORME, jamais pour une organisation.
 */
import { describe, expect, it } from 'vitest';

import { creerCompte } from '@/lib/mcp/comptes-service';
import { adresseSondeValide } from '@/lib/mcp/sonde';

import { fausseBase } from '../lib/mcp/fausse-base';

describe('adresse de sonde', () => {
  it.each([
    ['sonde-academy@test.veridian.site', true],
    ['sonde-orphelins-e2e@test.veridian.site', true],
    ['SONDE-Academy@TEST.veridian.site', true],
    ['robert.brunon@veridian.site', false],
    ['sonde-academy@veridian.site', false],
    ['sonde-academy@test.veridian.site.attaquant.example', false],
    ['academy@test.veridian.site', false],
    ['sonde-@test.veridian.site', false],
    ['sonde-x@sous.test.veridian.site', false],
  ])('%s → %s', (adresse, attendu) => {
    expect(adresseSondeValide(adresse)).toBe(attendu);
  });
});

describe('portée sonde', () => {
  it('refusée pour un compte d\'organisation', async () => {
    const db = fausseBase();
    await expect(creerCompte(db as never, { tenantId: 'aaaaaaaa-0000-4000-8000-00000000000a', nom: 'x', scopes: ['sonde'], creePar: 'admin' })).rejects.toMatchObject({ code: 'invalid_scope' });
  });

  it('acceptée pour un compte plateforme, sans vérifier d\'application', async () => {
    const db = fausseBase();
    const c = await creerCompte(db as never, { tenantId: null, nom: 'Sondes de prod', scopes: ['sonde'], creePar: 'admin' });
    expect(c.scopes).toEqual(['sonde']);
  });
});
