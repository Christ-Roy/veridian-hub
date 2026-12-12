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

  it('crée un compte PLATEFORME, même si le corps glisse un tenant ; secret rendu une fois ; audit', async () => {
    const { POST } = await import('@/app/api/admin/comptes-service/route');
    const glisse = await POST(req('POST', { nom: 'x', scopes: ['apps:ecriture:notifuse'], tenant_id: '11111111-1111-4111-8111-111111111111' }));
    expect(glisse.status).toBe(400);
    const r = await POST(req('POST', { nom: 'opérateur bastion', scopes: ['apps:ecriture:notifuse', 'apps:ecriture:twenty'] }));
    expect(r.status).toBe(201);
    const j = await r.json();
    expect(j.client_secret).toMatch(/^mcpx_/);
    expect(Object.values(comptes)[0].tenantId).toBeNull();
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'oauth.service.create', actor: 'token:ADMIN_SECRET' }) }));
    expect(JSON.stringify(audit.mock.calls)).not.toContain(j.client_secret);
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

  it('révocation : compte plateforme seulement, journalisée ; inconnu → 404', async () => {
    const { POST } = await import('@/app/api/admin/comptes-service/route');
    const { DELETE } = await import('@/app/api/admin/comptes-service/[id]/route');
    const { id } = await (await POST(req('POST', { nom: 'x', scopes: ['apps:lecture:notifuse'] }))).json();
    const ctx = (i: string) => ({ params: Promise.resolve({ id: i }) });
    expect((await DELETE(req('DELETE', undefined, `/${id}`), ctx(id))).status).toBe(200);
    expect(comptes[id].revokedAt).toBeInstanceOf(Date);
    expect((await DELETE(req('DELETE', undefined, '/44444444-4444-4444-8444-444444444444'), ctx('44444444-4444-4444-8444-444444444444'))).status).toBe(404);
    comptes['55555555-5555-4555-8555-555555555555'] = { id: '55555555-5555-4555-8555-555555555555', tenantId: '11111111-1111-4111-8111-111111111111', revokedAt: null, scopes: [] };
    expect((await DELETE(req('DELETE', undefined, '/5555'), ctx('55555555-5555-4555-8555-555555555555'))).status).toBe(404);
  });
});
