/** 09/12 : l'espace personnel vide créé par la migration VER-279 fermait le SSO d'ASD à Henri. On le retire, et lui seul. */
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const requireAdmin = vi.fn(async () => null as Response | null);
vi.mock('@/lib/admin/authenticate', () => ({ authenticateAdmin: async () => { const r = await requireAdmin(); return r ? { ok: false, response: r } : { ok: true, sessionEmail: null, hubUserId: null }; } }));
vi.mock('@/auth', () => ({ auth: vi.fn(async () => null) }));

const db = vi.hoisted(() => ({
  oauthServiceAccount: { updateMany: vi.fn(async () => ({ count: 0 })) },
  $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  tenant: { findUnique: vi.fn(), update: vi.fn(async () => ({})), count: vi.fn() },
  user: { findUnique: vi.fn() },
  tenantMember: { count: vi.fn(), findMany: vi.fn() },
  organisationAcces: { count: vi.fn() },
  organisation: { findUnique: vi.fn() },
  tenantIdp: { findUnique: vi.fn() },
  subscription: { count: vi.fn() },
  auditLog: { create: vi.fn(async () => ({})) },
}));
vi.mock('@/lib/prisma', () => ({ prisma: db }));

import { DELETE } from '@/app/api/admin/tenants/[id]/route';

const appel = (body: unknown = { confirm: true, espace_vide: true }) =>
  DELETE(new NextRequest('https://hub.test/api/admin/tenants/perso', { method: 'DELETE', headers: { 'x-admin-secret': 'x' }, body: JSON.stringify(body) }), {
    params: Promise.resolve({ id: 'perso' }),
  });

describe('DELETE /api/admin/tenants/[id] { espace_vide }', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireAdmin.mockResolvedValue(null);
    db.tenant.findUnique.mockResolvedValue({ id: 'perso', name: 'henri.carmona', userId: 'h', status: 'active', notifuseWorkspaceSlug: null, prospectionProvisionedAt: null });
    db.user.findUnique.mockResolvedValue({ id: 'u' });
    db.tenantMember.count.mockResolvedValue(0);
    db.tenantMember.findMany.mockResolvedValue([{ tenantId: 'asd' }]);
    db.tenant.count.mockResolvedValue(1);
    db.organisationAcces.count.mockResolvedValue(0);
    db.organisation.findUnique.mockResolvedValue({ type: 'individuel' });
    db.tenantIdp.findUnique.mockResolvedValue(null);
  });

  it('retire l\'espace vide d\'un compte qui vit dans une organisation, et le trace', async () => {
    const r = await appel();
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, mode: 'espace_vide' });
    expect((db.tenant.update.mock.calls[0] as never as [{ where: { id: string }; data: { status: string } }])[0]).toMatchObject({ where: { id: 'perso' }, data: { status: 'deleted' } });
    expect((db.auditLog.create.mock.calls[0] as never as [{ data: { action: string } }])[0].data.action).toBe('admin.tenant.delete_personal_empty');
  });

  it.each([
    ['un membre tiers', 'membres', () => db.tenantMember.count.mockResolvedValue(1)],
    ['un espace Notifuse', 'espace_notifuse', () => db.tenant.findUnique.mockResolvedValue({ id: 'perso', name: 'x', userId: 'h', status: 'active', notifuseWorkspaceSlug: 'ws', prospectionProvisionedAt: null })],
    ['un accès d\'app', 'acces_apps', () => db.organisationAcces.count.mockResolvedValue(2)],
    ['le type organisation', 'organisation', () => db.organisation.findUnique.mockResolvedValue({ type: 'organisation' })],
    ['un fournisseur SSO', 'fournisseur_sso', () => db.tenantIdp.findUnique.mockResolvedValue({ tenantId: 'perso' })],
    ['aucune autre organisation', 'aucune_autre_organisation', () => db.tenantMember.findMany.mockResolvedValue([])],
    ['pas de compte', 'pas_de_compte', () => db.user.findUnique.mockResolvedValue(null)],
  ])('refuse un espace avec %s, sans rien écrire', async (_l, motif, poser) => {
    poser();
    const r = await appel();
    expect(r.status).toBe(409);
    expect((await r.json()).motifs).toContain(motif);
    expect(db.tenant.update).not.toHaveBeenCalled();
    expect(db.auditLog.create).not.toHaveBeenCalled();
  });

  it('sans espace_vide, le chemin d\'orphelin refuse toujours un tenant qui a un compte', async () => {
    db.subscription.count.mockResolvedValue(0);
    expect((await appel({ confirm: true })).status).toBe(409);
    expect(db.tenant.update).not.toHaveBeenCalled();
  });
});
