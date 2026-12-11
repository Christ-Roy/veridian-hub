/**
 * Garde (parente, 30/11, correctif de fond de VER-279) : toute porte qui fait AGIR dans une app réservée (porte MCP, délégation,
 * rebond, emprunt) lit l'accès en usage « action » (`lib/tenant-apps/acces.ts`), jamais « affichage » ni les lignes `tenant_apps` à la
 * main. Le 30/11, « ouvert par défaut » lu aux portes a montré à l'IA les apps d'une organisation suspendue (cas 26) et délivré un jeton
 * vers une app jamais ouverte (cas 23). `getEnabledGatedApps` (usage « affichage ») ne sert qu'aux écrans listés ici.
 */
import { describe, expect, it } from 'vitest';

import { code, sourcesApplicatives } from './source';

const PORTES = ['lib/mcp/catalogue.ts', 'lib/delegation/jeton.ts', 'app/api/auth/bounce/complete/route.ts', 'lib/emprunt/entrees.ts'];
/** Écrans qui montrent sans faire agir. Une porte ajoutée ici serait une faute de relecture. */
const AFFICHAGE = ['app/dashboard/page.tsx', 'app/dashboard/ia/page.tsx', 'lib/apps/apps-ouvertes-de.ts', 'lib/tenant-apps/index.ts'];

/** L'usage de chaque appel : le premier 'action' ou 'affichage' qui suit l'ouverture de l'appel (les arguments peuvent contenir des appels). */
const appelsAcces = (src: string) => Array.from(src.matchAll(/\bapps?Accessibles?\(/g)).map((m) => /'(action|affichage)'/.exec(src.slice(m.index, m.index + 240))?.[0] ?? `sans usage : ${src.slice(m.index, m.index + 80)}`);

describe('accès aux apps réservées : les portes lisent « action »', () => {
  it.each(PORTES)('%s appelle l\'accès en usage « action », jamais « affichage »', (f) => {
    const src = code(f);
    const appels = appelsAcces(src);
    expect(appels.length, `${f} : aucun appel à appAccessible / appsAccessibles`).toBeGreaterThan(0);
    for (const a of appels) expect(a, `${f} : ${a}`).toMatch(/'action'/);
    expect(src, `${f} lit l'usage « affichage »`).not.toMatch(/'affichage'/);
    expect(src, `${f} lit getEnabledGatedApps (affichage)`).not.toMatch(/getEnabledGatedApps|ouvertesSelonLignes/);
    expect(src, `${f} lit tenant_apps à la main`).not.toMatch(/tenantApp\s*\.\s*find/);
  });

  it('getEnabledGatedApps et ouvertesSelonLignes ne servent qu\'aux écrans d\'affichage', () => {
    const hors = sourcesApplicatives().filter((f) => /getEnabledGatedApps|ouvertesSelonLignes/.test(code(f)) && !AFFICHAGE.includes(f) && f !== 'lib/tenant-apps/acces.ts');
    expect(hors).toEqual([]);
  });
});
