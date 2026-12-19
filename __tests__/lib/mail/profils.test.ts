/** Boîtes d'envoi (VER-297) : limite de plan par organisation, freemium 5, provisionne_max illimité ; la liste ne montre que les siennes. */
import { describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ meta: {} as unknown, nb: 0, comptes: [] as unknown[] }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    tenant: { findUnique: async () => ({ metadata: m.meta }) },
    account: { count: async () => m.nb, findMany: async ({ where }: { where: { userId: string } }) => (m.comptes as { userId: string }[]).filter((c) => c.userId === where.userId) },
  },
}));

import { comptesDe, limiteAtteinte, limiteProfils } from '@/lib/mail/profils';

describe('profils d\'envoi', () => {
  it('freemium : 5 boîtes, la 6e est refusée ; provisionne_max : illimité', async () => {
    m.meta = {};
    expect(await limiteProfils('t1')).toBe(5);
    m.nb = 4;
    expect(await limiteAtteinte('t1')).toBe(false);
    m.nb = 5;
    expect(await limiteAtteinte('t1')).toBe(true);
    m.meta = { plan_offert: 'provisionne_max' };
    expect(await limiteProfils('t1')).toBeNull();
    m.nb = 500;
    expect(await limiteAtteinte('t1')).toBe(false);
  });
  it('la liste ne rend que les boîtes de la personne, avec leur adresse, leur type et leur plafond', async () => {
    m.comptes = [
      { id: 'a1', userId: 'u1', mailAddress: 'alice@gmail.com', mailSendNeedsReauth: false },
      { id: 'a2', userId: 'u1', mailAddress: 'prospection@equipe.fr', mailSendNeedsReauth: true },
      { id: 'b1', userId: 'u2', mailAddress: 'bob@gmail.com', mailSendNeedsReauth: false },
    ];
    expect(await comptesDe('u1')).toEqual([
      { email: 'alice@gmail.com', type: 'gratuit', account_id: 'a1', needs_reauth: false, plafond_jour: 450 },
      { email: 'prospection@equipe.fr', type: 'workspace', account_id: 'a2', needs_reauth: true, plafond_jour: 1800 },
    ]);
  });
});
