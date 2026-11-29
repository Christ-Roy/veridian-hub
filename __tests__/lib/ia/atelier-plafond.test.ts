// @vitest-environment node
/** Le quota du dossier d'un atelier (parente, 29/11) : une seule fonction, fixé au dispatch, refus propre dans l'atelier. */
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { messageEspacePlein, plafondAtelierMo, quotaDuTenantMo } from '@/lib/ia/atelier-plafond';
// @ts-expect-error module .mjs sans déclaration de types
import { espacePlein, mesureurDossier, quotaAtelierMo, tailleSurDisque } from '../../../atelier/regles.mjs';

describe('plafondAtelierMo : la grille, une seule source', () => {
  it('freemium et sans plan 200, pro et business 1024, enterprise / provisionne_max / internal 2560', () => {
    expect([plafondAtelierMo('free'), plafondAtelierMo('freemium'), plafondAtelierMo(null), plafondAtelierMo(undefined)]).toEqual([200, 200, 200, 200]);
    expect([plafondAtelierMo('pro'), plafondAtelierMo('business')]).toEqual([1024, 1024]);
    expect([plafondAtelierMo('enterprise'), plafondAtelierMo('provisionne_max'), plafondAtelierMo('internal')]).toEqual([2560, 2560, 2560]);
  });
  it('un plan inconnu prend 200', () => {
    expect(plafondAtelierMo('plan-de-demain')).toBe(200);
    expect(plafondAtelierMo('')).toBe(200);
  });
  it('le tenant : le plus généreux de ses plans d\'app', () => {
    expect(quotaDuTenantMo({ notifusePlan: 'free', metadata: { crm_plan: 'business' } })).toBe(1024);
    expect(quotaDuTenantMo({ notifusePlan: 'free', metadata: { academy_plan: 'internal' } })).toBe(2560);
    expect(quotaDuTenantMo({ notifusePlan: null, metadata: null })).toBe(200);
  });
  it('le message de l\'espace plein dit la taille, la limite, et quoi faire', () => {
    const m = messageEspacePlein(212, 200);
    expect(m).toContain('212 Mo sur 200 Mo');
    expect(m).toContain('Videz d\'anciennes conversations depuis Mon IA');
    expect(m).toContain('passez à une offre supérieure');
    expect(messageEspacePlein(2600, 2560)).toContain('sur 2,5 Go');
  });
});

describe('dans l\'atelier : ATELIER_QUOTA_MO, mesure réelle du dossier, cache 60 s', () => {
  it('ATELIER_QUOTA_MO absent ou illisible : 200 (défaut du job)', () => {
    expect(quotaAtelierMo({})).toBe(200);
    expect(quotaAtelierMo({ ATELIER_QUOTA_MO: 'x' })).toBe(200);
    expect(quotaAtelierMo({ ATELIER_QUOTA_MO: '1024' })).toBe(1024);
  });
  it('au-dessus du quota : plein ; en dessous : passe', () => {
    const Mio = 1024 * 1024;
    expect(espacePlein(201 * Mio, 200)).toBe(true);
    expect(espacePlein(199 * Mio, 200)).toBe(false);
  });
  it('la taille est mesurée sur le disque, sous-dossiers compris', async () => {
    const d = mkdtempSync(path.join(tmpdir(), 'atelier-'));
    mkdirSync(path.join(d, 'a', 'b'), { recursive: true });
    writeFileSync(path.join(d, 'a', 'b', 'f'), Buffer.alloc(300_000, 1));
    expect(await tailleSurDisque(d)).toBeGreaterThanOrEqual(300_000);
  });
  it('mesure gardée 60 s, puis refaite', async () => {
    let n = 0;
    let t = 0;
    const m = mesureurDossier(async () => ++n * 1000, { maintenant: () => t });
    expect(await m('/d')).toBe(1000);
    t = 59_000;
    expect(await m('/d')).toBe(1000);
    t = 61_000;
    expect(await m('/d')).toBe(2000);
  });
});
