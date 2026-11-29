// @vitest-environment node
/** Espace de l'atelier plein : la fenêtre le dit en clair (taille, limite, quoi faire), jamais une erreur muette. */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/ia/atelier', () => ({
  appelerAtelier: async () =>
    new Response(['{"type":"erreur","code":"espace_plein","utilise_mo":212,"quota_mo":200}', '{"type":"fin","etat":"espace_plein","jetons":0}', ''].join('\n'), { status: 200 }),
}));
vi.mock('@/lib/ia/fils', () => ({ ecrireFil: async () => {} }));
vi.mock('@/lib/admin/audit-log', () => ({ writeAuditLog: async () => {} }));
vi.mock('@/lib/prisma', () => ({ prisma: {} }));

import { tourAbonnement } from '@/lib/ia/chat-abonnement';

describe('tourAbonnement : espace_plein', () => {
  it('rend le message clair de l\'espace plein', async () => {
    const r = tourAbonnement({ app: 'academy', email: 'r@x.io', hubUserId: 'u', tenantId: 't', sessionId: 's', nouvelle: true, messages: [{ id: '1', role: 'user', parts: [{ type: 'text', text: 'q' }] }] });
    const texte = await r.text();
    expect(texte).toContain("L'espace de votre assistant est plein (212 Mo sur 200 Mo");
    expect(texte).toContain('Videz d');
  });
});
