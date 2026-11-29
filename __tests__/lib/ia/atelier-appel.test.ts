// @vitest-environment node
/** La porte de l'atelier : session liée au triplet ET touchée par le Hub à l'instant (un tour en cours), sinon refus. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ session: null as null | Record<string, unknown> }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    iaSession: { findUnique: async () => m.session },
    user: { findFirst: async () => ({ id: 'u1', email: 'a@x.fr', name: 'A' }) },
  },
}));
vi.mock('@/lib/ia/branchements', () => ({ ouvrirSession: async () => ({ id: 's1' }), estActive: async () => true }));
vi.mock('@/lib/federation/obligation', () => ({ estFermee: async () => false }));

import { appelantPourAtelier, TOUR_FRAIS_MS } from '@/lib/ia/atelier-appel';

const D = { hubUserId: 'h1', tenantId: 't1', sessionId: 's1' };
const session = (il_y_a_ms: number, autre: Record<string, unknown> = {}) => ({
  id: 's1', hubUserId: 'h1', tenantId: 't1', app: 'crm', moteur: 'claude-code-abonnement', lastUsedAt: new Date(Date.now() - il_y_a_ms), ...autre,
});

describe('appelantPourAtelier', () => {
  beforeEach(() => { m.session = null; });
  it('session du triplet, touchée à l\'instant par le tour : admis', async () => {
    m.session = session(5_000);
    expect(await appelantPourAtelier(D)).toMatchObject({ t: D, qui: { hubUserId: 'h1', clientId: 'mon-ia-atelier' } });
  });
  it('session restée sans usage au-delà de la fenêtre d\'un tour (identifiant fuité ou rejoué) : refusé', async () => {
    m.session = session(TOUR_FRAIS_MS + 1_000);
    expect(await appelantPourAtelier(D)).toBeNull();
  });
  it('session d\'un autre utilisateur ou d\'un autre espace : refusé', async () => {
    m.session = session(5_000, { hubUserId: 'h2' });
    expect(await appelantPourAtelier(D)).toBeNull();
    m.session = session(5_000, { tenantId: 't2' });
    expect(await appelantPourAtelier(D)).toBeNull();
  });
});
