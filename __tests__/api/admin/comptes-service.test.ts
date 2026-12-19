/**
 * Comptes de service PLATEFORME par l'administration (VER-283) : gardien unique, compte toujours plateforme (jamais un tenant
 * venu du corps), secret rendu une seule fois, portées validées, révocation journalisée.
 */
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let refus: Response | null = null;
vi.mock('@/lib/admin/authenticate', () => ({
  authenticateAdmin: async () => (refus ? { ok: false, response: refus } : { ok: true, sessionEmail: null, hubUserId: null }),
}));
const comptes: Record<string, { id: string; tenantId: string | null; revokedAt: Date | null; scopes: string[] }> = {};
const audit = vi.fn(async () => ({}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    mcpApp: { findUnique: vi.fn(async ({ where }: { where: { appKey: string } }) => (['notifuse', 'twenty'].includes(where.appKey) ? { appKey: where.appKey, enabled: true } : null)) },
    oauthServiceAccount: {
      create: vi.fn(async ({ data }: { data: { tenantId: string | null; scopes: string[] } }) => {
        const id = '33333333-3333-4333-8333-333333333333';
        comptes[id] = { id, tenantId: data.tenantId, revokedAt: null, scopes: data.scopes };
        return { id, ...data };
      }),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => comptes[where.id] ?? null),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: { revokedAt: Date } }) => Object.assign(comptes[where.id], data)),
      findMany: vi.fn(async () => Object.values(comptes).map((c) => ({ ...c, nom: 'x', clientId: 'c', createdAt: new Date(), lastUsedAt: null, secretHash: 'NE-SORT-JAMAIS' }))),
    },
    auditLog: { create: audit },
    // Deux organisations : une réelle, une de batterie marquée (24 h) dont le propriétaire est un compte de test.
    tenant: {
      findFirst: vi.fn(async ({ where }: { where: { id: string } }) =>
        ({
          '11111111-1111-4111-8111-111111111111': { id: '11111111-1111-4111-8111-111111111111', userId: 'u-reel', metadata: {} },
          '44444444-4444-4444-8444-444444444444': { id: '44444444-4444-4444-8444-444444444444', userId: 'u-test', metadata: { organisation_de_test: { expire_le: new Date(Date.now() + 3600_000).toISOString() } } },
        })[where.id] ?? null),
    },
    user: { findFirst: vi.fn(async ({ where }: { where: { supabaseUserId: string } }) => ({ 'u-reel': { email: 'client@exemple.fr' }, 'u-test': { email: 'e2e-sso-x-prop@veridian.site' } })[where.supabaseUserId] ?? null) },
  },
}));

const req = (methode: string, corps?: unknown, chemin = '') =>
  new NextRequest(`https://app.veridian.site/api/admin/comptes-service${chemin}`, { method: methode, headers: { 'x-admin-secret': 'x' }, ...(corps ? { body: JSON.stringify(corps) } : {}) });

beforeEach(() => {
  refus = null;
  for (const k of Object.keys(comptes)) delete comptes[k];
  audit.mockClear();
});

describe('/api/admin/comptes-service', () => {
  it('sans le gardien admin : refus, rien n\'est créé', async () => {
    refus = new Response('{}', { status: 401 });
    const { POST } = await import('@/app/api/admin/comptes-service/route');
    expect((await POST(req('POST', { nom: 'opérateur bastion', scopes: ['apps:ecriture:notifuse'] }))).status).toBe(401);
    expect(Object.keys(comptes)).toHaveLength(0);
  });

  it('crée un compte PLATEFORME ; un tenant RÉEL glissé est refusé (403), rien n\'est créé ; secret rendu une fois ; audit', async () => {
    const { POST } = await import('@/app/api/admin/comptes-service/route');
    const glisse = await POST(req('POST', { nom: 'x', scopes: ['apps:ecriture:notifuse'], tenant_id: '11111111-1111-4111-8111-111111111111' }));
    expect([glisse.status, (await glisse.json()).error, Object.keys(comptes).length]).toEqual([403, 'organisation_reelle', 0]);
    const r = await POST(req('POST', { nom: 'opérateur bastion', scopes: ['apps:ecriture:notifuse', 'apps:ecriture:twenty'] }));
    expect(r.status).toBe(201);
    const j = await r.json();
    expect(j.client_secret).toMatch(/^mcpx_/);
    expect(Object.values(comptes)[0].tenantId).toBeNull();
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'oauth.service.create', actor: 'token:ADMIN_SECRET' }) }));
    expect(JSON.stringify(audit.mock.calls)).not.toContain(j.client_secret);
  });

  it('organisation de BATTERIE marquée : compte d\'organisation créé pour elle (preuves des apps, 13/12)', async () => {
    const { POST } = await import('@/app/api/admin/comptes-service/route');
    const r = await POST(req('POST', { nom: 'preuve prospection', scopes: ['apps:ecriture:notifuse'], tenant_id: '44444444-4444-4444-8444-444444444444' }));
    expect(r.status).toBe(201);
    expect(Object.values(comptes)[0].tenantId).toBe('44444444-4444-4444-8444-444444444444');
    const inconnue = await POST(req('POST', { nom: 'x', scopes: ['apps:ecriture:notifuse'], tenant_id: '99999999-9999-4999-8999-999999999999' }));
    expect(inconnue.status).toBe(403);
  });

  it('portée inconnue ou app absente du registre : refus', async () => {
    const { POST } = await import('@/app/api/admin/comptes-service/route');
    expect((await POST(req('POST', { nom: 'x', scopes: ['tout'] }))).status).toBe(400);
    expect((await POST(req('POST', { nom: 'x', scopes: ['apps:ecriture:inconnue'] }))).status).toBe(400);
  });

  it('liste sans secret ni empreinte', async () => {
    const { POST, GET } = await import('@/app/api/admin/comptes-service/route');
    await POST(req('POST', { nom: 'x', scopes: ['apps:lecture:notifuse'] }));
    const t = await (await GET(req('GET'))).text();
    expect(t).not.toContain('NE-SORT-JAMAIS');
    expect(t).not.toContain('mcpx_');
  });

  it('révocation : compte plateforme ou ORPHELIN, journalisée ; organisation vivante → 403 ; inconnu → 404', async () => {
    const { POST } = await import('@/app/api/admin/comptes-service/route');
    const { DELETE } = await import('@/app/api/admin/comptes-service/[id]/route');
    const { id } = await (await POST(req('POST', { nom: 'x', scopes: ['apps:lecture:notifuse'] }))).json();
    const ctx = (i: string) => ({ params: Promise.resolve({ id: i }) });
    expect((await DELETE(req('DELETE', undefined, `/${id}`), ctx(id))).status).toBe(200);
    expect(comptes[id].revokedAt).toBeInstanceOf(Date);
    expect((await DELETE(req('DELETE', undefined, '/44444444-4444-4444-8444-444444444444'), ctx('44444444-4444-4444-8444-444444444444'))).status).toBe(404);
    // Compte d'une organisation VIVANTE : elle le révoque elle-même (§6.1).
    comptes['55555555-5555-4555-8555-555555555555'] = { id: '55555555-5555-4555-8555-555555555555', tenantId: '11111111-1111-4111-8111-111111111111', revokedAt: null, scopes: [] };
    expect((await DELETE(req('DELETE', undefined, '/5555'), ctx('55555555-5555-4555-8555-555555555555'))).status).toBe(403);
    expect(comptes['55555555-5555-4555-8555-555555555555'].revokedAt).toBeNull();
    // Compte ORPHELIN (organisation disparue, 13/12) : l'administration le révoque.
    comptes['66666666-6666-4666-8666-666666666666'] = { id: '66666666-6666-4666-8666-666666666666', tenantId: '99999999-9999-4999-8999-999999999999', revokedAt: null, scopes: [] };
    expect((await DELETE(req('DELETE', undefined, '/6666'), ctx('66666666-6666-4666-8666-666666666666'))).status).toBe(200);
    expect(comptes['66666666-6666-4666-8666-666666666666'].revokedAt).toBeInstanceOf(Date);
  });
});
