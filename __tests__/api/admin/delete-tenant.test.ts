/**
 * Test smoke pour DELETE /api/admin/delete-tenant après removal Twenty (2026-05-18).
 *
 * Vérifie que la route :
 *   1. Refuse les non-admins (denial).
 *   2. Refuse sans confirm: true (400).
 *   3. Soft-delete les tenants + supprime user Auth.js.
 *   4. Ne mentionne plus Twenty dans les warnings.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const requireAdminMock = vi.fn(async () => null);
vi.mock('@/lib/admin/authenticate', () => ({ authenticateAdmin: async (...a: unknown[]) => { const r = (await ((...args: any[]) => requireAdminMock(...args))(...a)) as Response | null; return r ? { ok: false, response: r } : { ok: true, sessionEmail: null, hubUserId: null }; } }));

const deprovisionMock = vi.fn(async () => [{ app: 'prospection', cible: 'proprietaire', ok: true, detail: 'soft-delete' }]);
const oubli = vi.hoisted(() => vi.fn(async (..._a: any[]) => ({ membres: 1, invitations: 2 })));
const couper = vi.hoisted(() => vi.fn(async (..._a: any[]) => ({ coupees: 2, nonConfirmees: 1, echecs: 1 })));
vi.mock('@/lib/connecteurs/coffre', () => ({ couperToutes: couper }));
vi.mock('@/lib/connecteurs/porte', () => ({ retourConnecteur: () => 'https://hub.test/r' }));
vi.mock('@/lib/tenants/membres', () => ({ oublierCompte: oubli }));
vi.mock('@/lib/apps/deprovision', () => ({ deprovisionnerCompte: (...a: any[]) => deprovisionMock(...a) }));

const auditCreateMock = vi.fn(async () => ({}));
const userStore = new Map<string, any>();
const tenantStore = new Map<string, any>();

const tenantDeleteManyMock = vi.hoisted(() => vi.fn(async ({ where }: any) => ({ count: where.id.in.length })));
const tenantUpdateManyMock = vi.fn(async ({ where, data }: any) => {
  const ids: string[] = where.id?.in ?? [];
  let count = 0;
  for (const id of ids) {
    const cur = tenantStore.get(id);
    if (cur) {
      tenantStore.set(id, { ...cur, ...data });
      count += 1;
    }
  }
  return { count };
});

vi.mock('@/lib/prisma', () => ({
  prisma: {
    // 13/12 : la suppression révoque les comptes de service des organisations dans la même transaction.
    oauthServiceAccount: { updateMany: vi.fn(async () => ({ count: 0 })) },
    $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
    user: {
      findUnique: vi.fn(async ({ where }: any) => userStore.get(where.email) ?? null),
      delete: vi.fn(async ({ where }: any) => {
        for (const [email, u] of userStore) {
          if (u.id === where.id) {
            userStore.delete(email);
            return u;
          }
        }
        return null;
      }),
    },
    tenant: {
      findMany: vi.fn(async ({ where }: any) => {
        return Array.from(tenantStore.values()).filter(
          (t) => t.userId === where.userId && (where.deletedAt !== null || !t.deletedAt),
        );
      }),
      updateMany: tenantUpdateManyMock,
      deleteMany: tenantDeleteManyMock,
    },
    subscription: {
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    profile: {
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    auditLog: { create: auditCreateMock },
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  userStore.clear();
  tenantStore.clear();
  requireAdminMock.mockResolvedValue(null);
  tenantUpdateManyMock.mockClear();
});

function makeReq(body: any) {
  return { json: async () => body } as any;
}

describe('DELETE /api/admin/delete-tenant', () => {
  it('refuses non-admin', async () => {
    requireAdminMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }) as any,
    );
    const { DELETE } = await import('@/app/api/admin/delete-tenant/route');
    const res = await DELETE(makeReq({ email: 'a@test', confirm: true }));
    expect(res.status).toBe(403);
  });

  it('requires confirm: true', async () => {
    const { DELETE } = await import('@/app/api/admin/delete-tenant/route');
    const res = await DELETE(makeReq({ email: 'a@test' }));
    expect(res.status).toBe(400);
  });

  it('returns 404 if user not found', async () => {
    const { DELETE } = await import('@/app/api/admin/delete-tenant/route');
    const res = await DELETE(makeReq({ email: 'missing@test', confirm: true }));
    expect(res.status).toBe(404);
  });

  it('soft-deletes tenant + user, no twenty warning', async () => {
    userStore.set('a@test', { id: 'auth-1', supabaseUserId: 'uuid-1' });
    tenantStore.set('t1', {
      id: 't1',
      userId: 'uuid-1',
      notifuseWorkspaceSlug: 'ws',
    });
    const { DELETE } = await import('@/app/api/admin/delete-tenant/route');
    const res = await DELETE(makeReq({ email: 'a@test', confirm: true }));
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(JSON.stringify(body.actions).toLowerCase()).not.toContain('twenty');
    // Garde la trace par tenant pour audit
    expect(JSON.stringify(body.actions)).toContain('t1');
    // Warning notifuse préservé
    // L'espace Notifuse n'est plus « à nettoyer à la main » : il part avec le déprovisionnement.
    expect(JSON.stringify(body.actions)).not.toContain('manual cleanup');
    expect(deprovisionMock).toHaveBeenCalled();
  });

  it('ses connexions extérieures partent avec le compte ; une panne de révocation n\'empêche pas la suppression', async () => {
    const { DELETE } = await import('@/app/api/admin/delete-tenant/route');
    userStore.set('a@test', { id: 'auth-1', supabaseUserId: 'uuid-1' });
    const body = await (await DELETE(makeReq({ email: 'a@test', confirm: true }))).json();
    expect([couper.mock.calls[0][1], JSON.stringify(body.actions).includes('2 connexion(s) extérieure(s), dont 1 que le service n\'a pas confirmée(s)'), JSON.stringify(body.actions).includes('1 non coupée(s)')]).toEqual(['uuid-1', true, true]);
    // La seconde fois, le compte est parti : un branchement qui finissait pendant la suppression n'y survit pas.
    expect(couper.mock.calls.length).toBe(2);
    couper.mockRejectedValueOnce(new Error('base'));
    userStore.set('b@test', { id: 'auth-2', supabaseUserId: 'uuid-2' });
    const b2 = await (await DELETE(makeReq({ email: 'b@test', confirm: true }))).json();
    expect([b2.ok, JSON.stringify(b2.actions).includes('peut-être encore là')]).toEqual([true, true]);
  });

  it('N+1 regression guard: 3 tenants → 1 updateMany, not 3 updates', async () => {
    userStore.set('multi@test', { id: 'auth-m', supabaseUserId: 'uuid-m' });
    tenantStore.set('tm1', { id: 'tm1', userId: 'uuid-m', notifuseWorkspaceSlug: 'ws1' });
    tenantStore.set('tm2', { id: 'tm2', userId: 'uuid-m', notifuseWorkspaceSlug: null });
    tenantStore.set('tm3', { id: 'tm3', userId: 'uuid-m', notifuseWorkspaceSlug: 'ws3' });

    const { DELETE } = await import('@/app/api/admin/delete-tenant/route');
    const res = await DELETE(makeReq({ email: 'multi@test', confirm: true }));
    const body = await res.json();

    expect(body.ok).toBe(true);
    // Critique: une seule query DB peu importe le nombre de tenants
    expect(tenantUpdateManyMock).toHaveBeenCalledTimes(1);
    expect(tenantUpdateManyMock).toHaveBeenCalledWith({
      where: { id: { in: ['tm1', 'tm2', 'tm3'] } },
      data: expect.objectContaining({ status: 'deleted', deletedAt: expect.any(Date) }),
    });
    // Tous les tenants effectivement soft-deletés
    expect(tenantStore.get('tm1').status).toBe('deleted');
    expect(tenantStore.get('tm2').status).toBe('deleted');
    expect(tenantStore.get('tm3').status).toBe('deleted');
    // Warnings notifuse pour les 2 qui ont un slug
    const actionsStr = JSON.stringify(body.actions);
    expect(actionsStr).not.toContain('manual cleanup');
    expect((deprovisionMock.mock.calls.at(-1) as any)[0].tenants.map((t: any) => t.notifuseWorkspaceSlug)).toEqual(expect.arrayContaining(['ws1', 'ws3']));
  });

  it('handles 0 tenant gracefully (no updateMany call)', async () => {
    userStore.set('empty@test', { id: 'auth-e', supabaseUserId: 'uuid-e' });
    const { DELETE } = await import('@/app/api/admin/delete-tenant/route');
    const res = await DELETE(makeReq({ email: 'empty@test', confirm: true }));
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(tenantUpdateManyMock).not.toHaveBeenCalled();
    expect(JSON.stringify(body.actions)).toContain('No tenant row found');
  });

  it('oublie ses appartenances et ses invitations AVANT de supprimer le compte (clé étrangère, 24/11)', async () => {
    const { DELETE } = await import('@/app/api/admin/delete-tenant/route');
    userStore.set('inv@x.com', { id: 'u-inv', supabaseUserId: 'uuid-inv' });
    oubli.mockClear();
    let encoreLa = false;
    oubli.mockImplementationOnce(async () => { encoreLa = userStore.has('inv@x.com'); return { membres: 1, invitations: 2 }; });
    const res = await DELETE(new (await import('next/server')).NextRequest('http://x/api/admin/delete-tenant', { method: 'DELETE', body: JSON.stringify({ email: 'inv@x.com', confirm: true }) }));
    // `tenants` : les adresses que ses organisations avaient pré-inscrites partent avec lui (VER-227).
    expect(oubli.mock.calls[0][1]).toMatchObject({ id: 'u-inv', hubUserId: 'uuid-inv', tenants: expect.any(Array) });
    expect(encoreLa).toBe(true);
    expect((await res.json()).actions.join('\n')).toContain('1 appartenance(s), 2 invitation(s)');
  });

  it('déprovisionne les espaces du compte dans les apps avant de le supprimer', async () => {
    const { DELETE } = await import('@/app/api/admin/delete-tenant/route');
    userStore.set('dp@x.com', { id: 'u-dp', supabaseUserId: 'uuid-dp' });
    tenantStore.set('t-dp', { id: 't-dp', userId: 'uuid-dp', notifuseWorkspaceSlug: 'ws', prospectionProvisionedAt: new Date(), metadata: {} });
    deprovisionMock.mockClear();
    const res = await DELETE(new (await import('next/server')).NextRequest('http://x/api/admin/delete-tenant', { method: 'DELETE', body: JSON.stringify({ email: 'dp@x.com', confirm: true }) }));
    const body = await res.json();
    expect(deprovisionMock).toHaveBeenCalledWith({ email: 'dp@x.com', hubUserId: 'uuid-dp', tenants: [expect.objectContaining({ id: 't-dp' })] });
    expect(body.apps).toEqual([expect.objectContaining({ app: 'prospection', ok: true })]);
    // Plus de suppression sans trace : identifiant du compte et issues par app, jamais l'adresse.
    const audit = (auditCreateMock.mock.calls.at(-1) as any)[0].data;
    expect(audit).toMatchObject({ action: 'admin.tenant.delete', targetId: 'uuid-dp', payload: { apps: [{ app: 'prospection', ok: true }] } });
    expect(JSON.stringify(audit)).not.toContain('dp@x.com');
  });

  it('un tenant déjà supprimé n\'est ni redéprovisionné ni redaté ; le motif part à l\'audit', async () => {
    const { DELETE } = await import('@/app/api/admin/delete-tenant/route');
    userStore.set('mo@x.com', { id: 'u-mo', supabaseUserId: 'uuid-mo' });
    const ancien = new Date('2026-11-07T13:33:00Z');
    tenantStore.set('t-vieux', { id: 't-vieux', userId: 'uuid-mo', notifuseWorkspaceSlug: 'fgmc', deletedAt: ancien, metadata: {} });
    tenantStore.set('t-neuf', { id: 't-neuf', userId: 'uuid-mo', notifuseWorkspaceSlug: null, deletedAt: null, metadata: {} });
    deprovisionMock.mockClear();
    await DELETE(new (await import('next/server')).NextRequest('http://x/api/admin/delete-tenant', { method: 'DELETE', body: JSON.stringify({ email: 'mo@x.com', confirm: true, motif: 'décision Robert 07/11' }) }));
    expect((deprovisionMock.mock.calls.at(-1) as any)[0].tenants.map((t: any) => t.id)).toEqual(['t-neuf']);
    expect(tenantStore.get('t-vieux').deletedAt).toEqual(ancien);
    expect((auditCreateMock.mock.calls.at(-1) as any)[0].data.payload.motif).toBe('décision Robert 07/11');
  });

  // Robert, 12/12 : 1 210 organisations de batterie supprimées en douceur s'étaient accumulées au Hub.
  it('compte de TEST (e2e-…) : l\'organisation est effacée, pas marquée supprimée ; un compte réel garde la suppression douce', async () => {
    userStore.set('e2e-sso-x@veridian.site', { id: 'auth-9', supabaseUserId: 'uuid-9' });
    tenantStore.set('t9', { id: 't9', userId: 'uuid-9', notifuseWorkspaceSlug: null });
    tenantDeleteManyMock.mockClear();
    tenantUpdateManyMock.mockClear();
    const { DELETE } = await import('@/app/api/admin/delete-tenant/route');
    const body = await (await DELETE(makeReq({ email: 'e2e-sso-x@veridian.site', confirm: true }))).json();
    expect(tenantDeleteManyMock).toHaveBeenCalledWith({ where: { id: { in: ['t9'] } } });
    expect(tenantUpdateManyMock).not.toHaveBeenCalled();
    expect(JSON.stringify(body.actions)).toContain('Purged 1 test tenant');
    userStore.set('reel@client.fr', { id: 'auth-8', supabaseUserId: 'uuid-8' });
    tenantStore.set('t8', { id: 't8', userId: 'uuid-8', notifuseWorkspaceSlug: null });
    tenantDeleteManyMock.mockClear();
    await DELETE(makeReq({ email: 'reel@client.fr', confirm: true }));
    expect(tenantDeleteManyMock).not.toHaveBeenCalled();
    expect(tenantUpdateManyMock).toHaveBeenCalled();
  });
});
