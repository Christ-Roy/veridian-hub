/**
 * Test smoke pour GET /api/admin/list-tenants après removal Twenty (2026-05-18).
 *
 * Vérifie que la route :
 *   1. Refuse les non-admins (403).
 *   2. Liste les tenants sans le bloc `twenty` (qui n'existe plus).
 *   3. Garde `notifuse` et `prospection` dans la response.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const requireAdminMock = vi.fn(async () => null);
vi.mock('@/lib/admin/authenticate', () => ({ authenticateAdmin: async (...a: unknown[]) => { const r = (await ((...args: any[]) => requireAdminMock(...args))(...a)) as Response | null; return r ? { ok: false, response: r } : { ok: true, sessionEmail: null, hubUserId: null }; } }));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    tenant: {
      count: vi.fn(async () => 1231),
      findMany: vi.fn(async () => [
        {
          id: 't1',
          userId: 'u-uuid-1',
          name: 'Test Tenant',
          status: 'active',
          slug: 'test',
          prospectionPlan: 'freemium',
          prospectionProvisionedAt: new Date(),
          notifuseWorkspaceSlug: 'test-ws',
          notifusePlan: 'business',
          metadata: { notifuse_plan: 'free' },
          trialEndsAt: new Date(),
          createdAt: new Date(),
        },
      ]),
    },
    user: {
      findMany: vi.fn(async () => [
        { supabaseUserId: 'u-uuid-1', email: 'a@test', createdAt: new Date() },
      ]),
    },
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/admin/list-tenants', () => {
  it('returns tenants with notifuse + prospection blocks (no twenty)', async () => {
    const { GET } = await import('@/app/api/admin/list-tenants/route');
    const res = await GET({} as any);
    const body = await res.json();
    expect(body.total).toBe(1);
    expect(body.tenants[0].services).toHaveProperty('notifuse');
    expect(body.tenants[0].services).toHaveProperty('prospection');
    expect(body.tenants[0].services).not.toHaveProperty('twenty');
  });

  it('exposes typed notifuse_plan from notifusePlan column (not metadata)', async () => {
    const { GET } = await import('@/app/api/admin/list-tenants/route');
    const res = await GET({} as any);
    const body = await res.json();
    // La colonne typée a priorité sur metadata.notifuse_plan (rétrocompat)
    expect(body.tenants[0].services.notifuse.plan).toBe('business');
  });

  it('refuses non-admin via requireAdmin denial', async () => {
    requireAdminMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }) as any,
    );
    const { GET } = await import('@/app/api/admin/list-tenants/route');
    const res = await GET({} as any);
    expect(res.status).toBe(403);
  });

  // Robert, 12/12 : la liste rendait aussi les organisations supprimées (1 231 sur 1 269).
  it('par défaut, seulement les organisations vivantes ; ?avec_supprimees=1 les ajoute ; le nombre de supprimées est rendu', async () => {
    const { prisma } = await import('@/lib/prisma');
    const findMany = prisma.tenant.findMany as unknown as ReturnType<typeof vi.fn>;
    const { GET } = await import('@/app/api/admin/list-tenants/route');
    findMany.mockClear();
    const body = await (await GET({ nextUrl: new URL('https://app.veridian.site/api/admin/list-tenants') } as any)).json();
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { deletedAt: null, NOT: { status: 'deleted' } } }));
    expect(body.supprimees).toBe(1231);
    findMany.mockClear();
    await GET({ nextUrl: new URL('https://app.veridian.site/api/admin/list-tenants?avec_supprimees=1') } as any);
    expect(findMany.mock.calls[0][0]).not.toHaveProperty('where');
  });
});
