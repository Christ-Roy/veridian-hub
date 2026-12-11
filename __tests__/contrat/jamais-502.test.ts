/**
 * Garde (30/11) : aucune route hors admin ne rend un 502. Le Hub est servi derrière Cloudflare, qui remplace un 502 de l'origine par sa
 * propre page : le corps JSON (le code d'erreur) n'arrive jamais à l'écran. Constaté deux fois : visites Analytics (26/11) et « Connecter
 * Claude » (Robert, 30/11 : « La connexion n'a pas pu démarrer », sans code). Une app en panne derrière nous se dit en 503.
 * Les routes `/api/admin` restent libres : elles servent la CLI, sur le même hôte mais jamais lues par un écran client.
 */
import { describe, expect, it } from 'vitest';

import { code, parcourir } from './source';

describe('jamais de 502 hors admin', () => {
  it('aucune route de app/api (hors admin) ne rend status: 502', () => {
    const fautives = parcourir('app/api')
      .filter((f) => /route\.ts$/.test(f) && !f.startsWith('app/api/admin/'))
      .filter((f) => /status\s*:\s*502\b/.test(code(f)));
    expect(fautives).toEqual([]);
  });
});
