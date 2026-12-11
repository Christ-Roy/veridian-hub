/**
 * Depuis VER-278, l'atelier naît du clic « Connecter Claude » : la route admin n'est plus qu'un coupe-circuit par tenant,
 * sans liste ni plafond par client (ATELIER_CAPACITE supprimé). Audit ; métadonnées voisines gardées.
 */
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ tenants: new Map<string, { id: string; deletedAt: null; metadata: Record<string, unknown> }>(), audit: vi.fn() }));
vi.mock('@/lib/admin/authenticate', () => ({ authenticateAdmin: async () => ({ ok: true, sessionEmail: null, hubUserId: null }) }));
vi.mock('@/lib/admin/audit-log', () => ({ writeAuditLog: (...a: unknown[]) => m.audit(...a) }));
vi.mock('@/lib/tenants/metadata-fusion', () => ({
  fusionnerMetadata: async (_db: unknown, id: string, patch: Record<string, unknown>) => { const t = m.tenants.get(id)!; t.metadata = { ...t.metadata, ...patch }; },
}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    tenant: {
      findUnique: async ({ where }: { where: { id: string } }) => m.tenants.get(where.id) ?? null,
      findMany: async () => [...m.tenants.values()].filter((t) => (t.metadata.ia_atelier as { coupe?: boolean } | undefined)?.coupe === true),
    },
  },
}));

import { GET, POST } from '@/app/api/admin/ia/atelier/route';
import { atelierOuvertPourTenant } from '@/lib/ia/atelier';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const req = (corps?: unknown) => new NextRequest('https://app.veridian.site/api/admin/ia/atelier', { method: corps === undefined ? 'GET' : 'POST', body: corps === undefined ? undefined : JSON.stringify(corps) });

beforeEach(() => {
  m.tenants.clear();
  m.tenants.set(A, { id: A, deletedAt: null, metadata: { crm: { workspace_id: 'w' } } });
  m.tenants.set(B, { id: B, deletedAt: null, metadata: {} });
  m.audit.mockClear();
});

describe('POST /api/admin/ia/atelier : coupe-circuit', () => {
  it('fermer coupe le tenant, garde ses autres métadonnées, journalise', async () => {
    expect((await POST(req({ tenant_id: A, ouvert: false }))).status).toBe(200);
    expect(m.tenants.get(A)!.metadata).toMatchObject({ crm: { workspace_id: 'w' }, ia_atelier: { coupe: true } });
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'admin.ia.atelier', targetId: A }));
  });

  it('aucun plafond par client : ouvrir deux tenants passe (plus de 409 capacite_atteinte)', async () => {
    expect((await POST(req({ tenant_id: A, ouvert: true }))).status).toBe(200);
    expect((await POST(req({ tenant_id: B, ouvert: true }))).status).toBe(200);
  });

  it('un tenant coupé n\'est plus ouvert, même avec un atelier vivant ; rouvrir retire la coupe', async () => {
    const env = { ATELIER_SECRET: 's'.repeat(40) } as NodeJS.ProcessEnv;
    const db = { tenant: { findUnique: async ({ where }: { where: { id: string } }) => m.tenants.get(where.id) ?? null, findMany: async () => [] } };
    await POST(req({ tenant_id: A, ouvert: false }));
    expect(await atelierOuvertPourTenant(db as never, A, env)).toBe(false);
    expect((await (await GET(req())).json()).coupes).toEqual([A]);
    await POST(req({ tenant_id: A, ouvert: true }));
    expect((await (await GET(req())).json()).coupes).toEqual([]);
  });

  it('tenant inconnu : 404 ; corps invalide : 400', async () => {
    expect((await POST(req({ tenant_id: '33333333-3333-4333-8333-333333333333', ouvert: true }))).status).toBe(404);
    expect((await POST(req({ tenant_id: 'x', ouvert: true }))).status).toBe(400);
  });
});
