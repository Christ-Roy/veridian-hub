// @vitest-environment node
import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ admin: vi.fn(), regler: vi.fn(), lire: vi.fn() }));
vi.mock('@/lib/admin/authenticate', () => ({ authenticateAdmin: async () => { const r = (await m.admin()) as Response | null; return r ? { ok: false, response: r } : { ok: true, sessionEmail: null, hubUserId: null }; } }));
vi.mock('@/lib/prisma', () => ({ prisma: {} }));
vi.mock('@/lib/organisations/liens', async (o) => ({ ...(await o<object>()), reglerLiens: (...a: unknown[]) => m.regler(...a), lireLiens: () => m.lire() }));

import { GET, PUT } from '@/app/api/admin/organisations/[id]/liens/route';

const T = '11111111-1111-4111-8111-111111111111';
const ctx = (id = T) => ({ params: Promise.resolve({ id }) });
const put = (corps: unknown, id = T) => PUT(new NextRequest('https://h/x', { method: 'PUT', body: JSON.stringify(corps) }), ctx(id));
beforeEach(() => {
  vi.clearAllMocks();
  m.admin.mockResolvedValue(null);
  m.lire.mockResolvedValue([]);
  m.regler.mockImplementation(async (_db: unknown, d: { liens: unknown[] }) => ({ liens: d.liens }));
});

describe('outils de l\'organisation, opérateur seulement', () => {
  it('sans droit d\'opérateur : la réponse de la garde, rien n\'est lu ni écrit', async () => {
    m.admin.mockResolvedValue(NextResponse.json({ error: 'unauthorized' }, { status: 401 }));
    expect((await GET(new NextRequest('https://h/x'), ctx())).status).toBe(401);
    expect((await put({ liens: [] })).status).toBe(401);
    expect(m.regler).not.toHaveBeenCalled();
  });
  it('200 la liste réglée ; 400 une adresse non https, un champ inconnu, un identifiant faux ; 404 tenant absent', async () => {
    const r = await put({ liens: [{ nom: 'ERP', url: 'https://erp.exemple.fr/', icone: 'erp' }] });
    expect(r.status).toBe(200);
    expect(m.regler.mock.calls[0][1]).toMatchObject({ tenantId: T, liens: [{ nom: 'ERP', icone: 'erp', acces: 'tous' }] });
    expect((await put({ liens: [{ nom: 'ERP', url: 'http://erp.exemple.fr/' }] })).status).toBe(400);
    expect((await put({ liens: [{ nom: 'ERP', url: 'https://a.fr/', secret: 'x' }] })).status).toBe(400);
    expect((await put({ liens: [] }, 'pas-un-id')).status).toBe(400);
    m.regler.mockResolvedValue({ refus: 'tenant_introuvable' });
    expect((await put({ liens: [] })).status).toBe(404);
  });
});
