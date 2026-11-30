/**
 * Accès à deux usages (parente, 30/11) : une condition par test. Chaque test a été vu rouge au sabotage de sa condition.
 * La fausse base applique VRAIMENT les filtres (`userId`, `status notIn`, `OR`, `id`) : un filtre ignoré se verrait.
 */
import { describe, expect, it } from 'vitest';

import { APPS_RESERVEES, appAccessible, appsAccessibles } from '@/lib/tenant-apps/acces';
import { GATED_APP_KEYS, OUVERTES_PAR_DEFAUT } from '@/lib/tenant-apps';

type Ligne = { userId: string; appKey: string; enabled: boolean };
type T = { id: string; userId: string; status?: string; deletedAt?: Date | null; metadata?: unknown };
type M = { userId: string; tenantId: string; deletedAt?: Date | null };
type O = { tenantId: string; modules: string[] };

function base({ lignes = [], tenants = [], membres = [], orgs = [], panne = false }: { lignes?: Ligne[]; tenants?: T[]; membres?: M[]; orgs?: O[]; panne?: boolean }) {
  return {
    tenantApp: {
      findMany: async ({ where }: { where: { userId: string; appKey?: { in: string[] } } }) => {
        if (panne) throw new Error('base');
        return lignes.filter((l) => l.userId === where.userId && (!where.appKey || where.appKey.in.includes(l.appKey)));
      },
    },
    tenantMember: {
      findMany: async ({ where }: { where: { userId: string; tenantId?: string } }) =>
        membres.filter((m) => m.userId === where.userId && !m.deletedAt && (!where.tenantId || m.tenantId === where.tenantId)),
    },
    tenant: {
      findMany: async ({ where }: { where: { status?: { notIn: string[] }; OR: ({ userId: string } | { id: { in: string[] } })[]; id?: string } }) =>
        tenants.filter(
          (t) =>
            !t.deletedAt &&
            !(where.status?.notIn ?? []).includes(t.status ?? 'active') &&
            where.OR.some((c) => ('userId' in c ? t.userId === c.userId : c.id.in.includes(t.id))) &&
            (!where.id || t.id === where.id),
        ),
    },
    organisation: {
      findMany: async ({ where }: { where: { tenantId: { in: string[] } } }) => orgs.filter((o) => where.tenantId.in.includes(o.tenantId)),
    },
  } as never;
}

const U = 'u-1';
const espaceCrm = { crm: { workspace_id: 'ws-1' } };

describe('apps réservées par conception', () => {
  it('liste explicite : le CMS, et aucune réservée n\'est ouverte par défaut', () => {
    expect(APPS_RESERVEES).toEqual(['cms']);
    expect(APPS_RESERVEES.filter((k) => OUVERTES_PAR_DEFAUT.includes(k))).toEqual([]);
    expect([...GATED_APP_KEYS].sort()).toEqual([...OUVERTES_PAR_DEFAUT, ...APPS_RESERVEES].sort());
  });

  it('réservée, sans ligne : fermée aux deux usages, même avec son espace noté', async () => {
    const db = base({ tenants: [{ id: 't1', userId: U, metadata: { cms: { workspace_id: 'c1' } } }] });
    expect(await appAccessible(db, U, 'cms', 'affichage')).toBe(false);
    expect(await appAccessible(db, U, 'cms', 'action')).toBe(false);
  });

  it('réservée, activée explicitement : ouverte', async () => {
    expect(await appAccessible(base({ lignes: [{ userId: U, appKey: 'cms', enabled: true }] }), U, 'cms', 'action')).toBe(true);
  });
});

describe('Builder : ouvert seulement là où son espace existe', () => {
  it('sans espace : fermé aux deux usages ; espace noté dans une organisation vivante : ouvert ; coupure : fermé', async () => {
    expect(await appAccessible(base({}), U, 'builder', 'affichage')).toBe(false);
    expect(await appAccessible(base({ tenants: [{ id: 't1', userId: U, metadata: {} }] }), U, 'builder', 'action')).toBe(false);
    expect(await appAccessible(base({ tenants: [{ id: 't1', userId: U, metadata: { builder: { workspace_id: 't1' } } }] }), U, 'builder', 'action')).toBe(true);
    expect(await appAccessible(base({ tenants: [{ id: 't1', userId: U, status: 'suspended', metadata: { builder: { workspace_id: 't1' } } }] }), U, 'builder', 'action')).toBe(false);
    expect(await appAccessible(base({ lignes: [{ userId: U, appKey: 'builder', enabled: false }], tenants: [{ id: 't1', userId: U, metadata: { builder: { workspace_id: 't1' } } }] }), U, 'builder', 'action')).toBe(false);
  });
});

describe('affichage', () => {
  it('ouvert par défaut, sans ligne ni espace', async () => {
    expect(await appsAccessibles(base({}), U, ['twenty', 'analytics', 'academy'], 'affichage')).toEqual(new Set(['twenty', 'analytics', 'academy']));
  });
});

describe('action', () => {
  it('ouvert par défaut mais sans espace noté : fermé', async () => {
    expect(await appAccessible(base({ tenants: [{ id: 't1', userId: U, metadata: {} }] }), U, 'twenty', 'action')).toBe(false);
  });

  it('espace noté dans sa propre organisation vivante : ouvert', async () => {
    expect(await appAccessible(base({ tenants: [{ id: 't1', userId: U, metadata: espaceCrm }] }), U, 'twenty', 'action')).toBe(true);
  });

  it('espace noté dans une organisation dont il est membre : ouvert', async () => {
    const db = base({ tenants: [{ id: 't2', userId: 'autre', metadata: espaceCrm }], membres: [{ userId: U, tenantId: 't2' }] });
    expect(await appAccessible(db, U, 'twenty', 'action')).toBe(true);
  });

  it('espace noté seulement dans une organisation suspendue : fermé (cas 26)', async () => {
    const db = base({ tenants: [{ id: 't2', userId: 'autre', status: 'suspended', metadata: espaceCrm }], membres: [{ userId: U, tenantId: 't2' }] });
    expect(await appAccessible(db, U, 'twenty', 'action')).toBe(false);
  });

  it('espace noté dans une organisation supprimée : fermé', async () => {
    expect(await appAccessible(base({ tenants: [{ id: 't1', userId: U, deletedAt: new Date(), metadata: espaceCrm }] }), U, 'twenty', 'action')).toBe(false);
  });

  it('coupure explicite : fermé, même avec son espace', async () => {
    const db = base({ lignes: [{ userId: U, appKey: 'twenty', enabled: false }], tenants: [{ id: 't1', userId: U, metadata: espaceCrm }] });
    expect(await appAccessible(db, U, 'twenty', 'action')).toBe(false);
    expect(await appAccessible(db, U, 'twenty', 'affichage')).toBe(false);
  });

  it('dans CETTE organisation : l\'espace d\'une autre ne compte pas (délégation, cas 23)', async () => {
    const db = base({ tenants: [{ id: 't1', userId: U, metadata: espaceCrm }, { id: 't2', userId: U, metadata: {} }] });
    expect(await appAccessible(db, U, 'twenty', 'action', { tenantId: 't2' })).toBe(false);
    expect(await appAccessible(db, U, 'twenty', 'action', { tenantId: 't1' })).toBe(true);
  });

  it('organisation écartée par la preuve : elle ne compte pas', async () => {
    expect(await appAccessible(base({ tenants: [{ id: 't1', userId: U, metadata: espaceCrm }] }), U, 'twenty', 'action', { sauf: ['t1'] })).toBe(false);
  });

  it('l\'organisation qui a coché l\'app ouvre à ses membres (option A), sans espace noté', async () => {
    const db = base({ tenants: [{ id: 't2', userId: 'autre', metadata: {} }], membres: [{ userId: U, tenantId: 't2' }], orgs: [{ tenantId: 't2', modules: ['crm'] }] });
    expect(await appAccessible(db, U, 'twenty', 'action')).toBe(true);
  });

  it('activation explicite : ouverte, sans exiger l\'espace', async () => {
    expect(await appAccessible(base({ lignes: [{ userId: U, appKey: 'academy', enabled: true }] }), U, 'academy', 'action')).toBe(true);
  });

  it('rebond (espace qui peut naître) : ouvert par défaut sans espace, une coupure refuse', async () => {
    expect(await appAccessible(base({}), U, 'academy', 'action', { espace: 'peut_naitre' })).toBe(true);
    expect(await appAccessible(base({ lignes: [{ userId: U, appKey: 'academy', enabled: false }] }), U, 'academy', 'action', { espace: 'peut_naitre' })).toBe(false);
  });

  it('une lecture ratée n\'ouvre rien', async () => {
    expect(await appsAccessibles(base({ panne: true, tenants: [{ id: 't1', userId: U, metadata: espaceCrm }] }), U, ['twenty'], 'action')).toEqual(new Set());
  });
});
