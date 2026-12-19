/**
 * Garde CASA (ASVS V14.4) : `Permissions-Policy` posée sur toutes les pages du Hub.
 *
 * Sans cet en-tête, une page encadrée ou injectée peut demander caméra, micro ou géolocalisation
 * au nom du Hub. Le Hub n'utilise aucune de ces fonctions : on les coupe explicitement.
 * Constat VER-292 (auto-évaluation CASA, 19/12/2026) : en-tête absent des réponses staging et prod.
 */

import { describe, it, expect } from 'vitest';
const nextConfig = require('../../next.config.js');

type Entete = { key: string; value: string };

describe('next.config.js — Permissions-Policy (CASA, VER-292)', () => {
  it('pose Permissions-Policy sur toutes les routes', async () => {
    const regles: Array<{ source: string; headers: Entete[] }> = await nextConfig.headers();
    const globale = regles.find((r) => r.source === '/:path*');
    expect(globale, 'une règle globale /:path* doit exister').toBeDefined();
    const pp = globale!.headers.find((h) => h.key === 'Permissions-Policy');
    expect(pp, 'Permissions-Policy absente de la règle globale').toBeDefined();
  });

  it('coupe caméra, micro, géolocalisation et USB pour toutes les origines', async () => {
    const regles: Array<{ source: string; headers: Entete[] }> = await nextConfig.headers();
    const pp = regles
      .find((r) => r.source === '/:path*')!
      .headers.find((h) => h.key === 'Permissions-Policy')!.value;
    for (const fonction of ['camera', 'microphone', 'geolocation', 'usb']) {
      expect(pp).toContain(`${fonction}=()`);
    }
  });
});
