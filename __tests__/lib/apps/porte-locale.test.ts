import { describe, expect, it } from 'vitest';

import { porteLocale } from '@/lib/apps/porte-locale';

/** Base minimale : un compte, ses organisations, leurs règles de connexion. */
function base(o: { prouvee?: boolean; existe?: boolean; obligatoire?: boolean; membre?: boolean; proprietaire?: boolean; orgSupprimee?: boolean; membreRetire?: boolean }) {
  const HUB = '11111111-1111-4111-8111-111111111111';
  const ORG = 'org-1';
  return {
    user: { findFirst: async () => (o.existe === false ? null : { emailVerified: o.prouvee ? new Date() : null, supabaseUserId: HUB }) },
    tenantConnexion: { findMany: async () => (o.obligatoire ? [{ tenantId: ORG }] : []) },
    tenantMember: { findMany: async () => (o.membre ? [{ tenantId: ORG, deletedAt: o.membreRetire ? new Date() : null }].filter((m) => !m.deletedAt) : []) },
    tenant: {
      count: async ({ where }: any) => {
        if (o.orgSupprimee) return 0;
        const parProprietaire = o.proprietaire && where.OR.some((c: any) => c.userId === HUB);
        const parMembre = where.OR.some((c: any) => c.id?.in?.includes(ORG));
        return parProprietaire || parMembre ? 1 : 0;
      },
    },
  } as any;
}

describe('porte locale d\'une app (§6bis.8.0.1)', () => {
  it('compte prouvé dans une organisation obligatoire : fermée', async () => {
    expect(await porteLocale(base({ prouvee: true, obligatoire: true, membre: true }), 'a@b.fr')).toEqual({ fermee: true, raison: 'adresse_prouvee' });
  });
  it('compte non prouvé hors organisation obligatoire : ouverte (relié, il serait enfermé dehors)', async () => {
    expect(await porteLocale(base({ prouvee: false }), 'a@b.fr')).toEqual({ fermee: false, raison: 'adresse_non_prouvee' });
  });
  it('compte prouvé hors organisation obligatoire : fermée (le rebond le sert)', async () => {
    expect(await porteLocale(base({ prouvee: true }), 'a@b.fr')).toEqual({ fermee: true, raison: 'adresse_prouvee' });
  });
  it('compte non prouvé MEMBRE d\'une organisation obligatoire : fermée', async () => {
    expect(await porteLocale(base({ prouvee: false, obligatoire: true, membre: true }), 'a@b.fr')).toEqual({ fermee: true, raison: 'connexion_obligatoire' });
  });
  it('compte non prouvé PROPRIÉTAIRE d\'une organisation obligatoire : fermée', async () => {
    expect(await porteLocale(base({ prouvee: false, obligatoire: true, proprietaire: true }), 'a@b.fr')).toEqual({ fermee: true, raison: 'connexion_obligatoire' });
  });
  it('organisation obligatoire supprimée ou membre retiré : la règle ne tient plus', async () => {
    expect((await porteLocale(base({ prouvee: false, obligatoire: true, membre: true, orgSupprimee: true }), 'a@b.fr')).fermee).toBe(false);
    expect((await porteLocale(base({ prouvee: false, obligatoire: true, membre: true, membreRetire: true }), 'a@b.fr')).fermee).toBe(false);
  });
  it('adresse inconnue du Hub : ouverte (client d\'avant le Hub)', async () => {
    expect(await porteLocale(base({ existe: false }), 'a@b.fr')).toEqual({ fermee: false, raison: 'inconnue' });
  });
  it('une lecture ratée lève : jamais « ouverte » par erreur', async () => {
    const db = base({ prouvee: false });
    db.user.findFirst = async () => { throw new Error('base injoignable'); };
    await expect(porteLocale(db, 'a@b.fr')).rejects.toThrow();
  });
});
