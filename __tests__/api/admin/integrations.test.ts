// @vitest-environment node
/** Banc d'essai « Intégrations » (08/12) : même origine, session d'administrateur seule, ses espaces seulement. */
import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ garde: vi.fn(), tenant: vi.fn(), del: vi.fn(), audit: vi.fn(), essai: vi.fn() }));
vi.mock('@/lib/admin/authenticate', () => ({ authenticateAdmin: m.garde }));
vi.mock('@/lib/prisma', () => ({ prisma: { tenant: { findFirst: m.tenant }, fournisseurConnexion: { deleteMany: m.del }, auditLog: { create: m.audit } } }));
vi.mock('@/lib/fournisseurs/couper', () => ({ couperFournisseur: async () => ({ effacees: 1, revocation: 'sans_point' }) }));
vi.mock('@/lib/fournisseurs/essais', async (orig) => ({ ...(await orig<typeof import('@/lib/fournisseurs/essais')>()), lancerEssai: m.essai }));

import { POST } from '@/app/api/admin/integrations/route';

const BASE = 'https://app.veridian.site';
const TENANT = '11111111-1111-4111-8111-111111111111';
const ADMIN = { userId: 'u', hubUserId: '53245ae1-6bf8-4ec6-870f-32d75b7c0281', email: 'a@v' };
const req = (corps: object, origin: string | null = BASE) =>
  new NextRequest(`${BASE}/api/admin/integrations`, { method: 'POST', body: JSON.stringify(corps), headers: origin ? { origin, 'content-type': 'application/json' } : { 'content-type': 'application/json' } });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('FLUX_COOKIE_KEY', 'k'.repeat(40));
  vi.stubEnv('NEXTAUTH_URL', BASE);
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', BASE);
  vi.stubEnv('INTEG_MICROSOFT_CLIENT_ID', 'ms-client');
  vi.stubEnv('INTEG_MICROSOFT_CLIENT_SECRET', 'ms-secret');
  m.garde.mockResolvedValue({ ok: true, sessionEmail: ADMIN.email, admin: ADMIN });
  m.tenant.mockResolvedValue({ id: TENANT });
  m.del.mockResolvedValue({ count: 1 });
  m.essai.mockResolvedValue({ ok: true, resume: 'r', appels: [] });
});

describe('POST /api/admin/integrations', () => {
  it('refuse une autre origine, avant même le gardien', async () => {
    const r = await POST(req({ action: 'connecter', fournisseur: 'microsoft', tenantId: TENANT, usages: ['mail'] }, 'https://evil.example'));
    expect(r.status).toBe(403);
    expect(m.garde).not.toHaveBeenCalled();
  });

  it('exige une session d’administrateur (jamais la clé) : le gardien est appelé en session seule', async () => {
    m.garde.mockResolvedValue({ ok: false, response: NextResponse.json({ error: 'forbidden' }, { status: 403 }) });
    const r = await POST(req({ action: 'connecter', fournisseur: 'microsoft', tenantId: TENANT, usages: ['mail'] }));
    expect(r.status).toBe(403);
    expect(m.garde).toHaveBeenCalledWith(expect.anything(), { sessionSeule: true });
  });

  it('n’agit que sur un espace dont l’administrateur est propriétaire', async () => {
    m.tenant.mockResolvedValue(null);
    const r = await POST(req({ action: 'deconnecter', fournisseur: 'microsoft', tenantId: TENANT }));
    expect(r.status).toBe(403);
    expect(m.tenant).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ userId: ADMIN.hubUserId, deletedAt: null }) }));
    expect(m.del).not.toHaveBeenCalled();
  });

  it('rend l’adresse de consentement, retour sur la page de l’espace', async () => {
    const r = await POST(req({ action: 'connecter', fournisseur: 'microsoft', tenantId: TENANT, usages: ['mail'] }));
    expect(r.status).toBe(200);
    const u = new URL((await r.json()).url);
    expect(u.host).toBe('login.microsoftonline.com');
    expect(u.searchParams.get('redirect_uri')).toBe(`${BASE}/api/fournisseurs/microsoft/retour`);
  });

  it('refuse un fournisseur ou un essai inconnu', async () => {
    expect((await POST(req({ action: 'essai', fournisseur: 'yahoo', tenantId: TENANT, essai: 'x' }))).status).toBe(404);
    expect((await POST(req({ action: 'essai', fournisseur: 'microsoft', tenantId: TENANT, essai: 'vol' }))).status).toBe(404);
    expect(m.essai).not.toHaveBeenCalled();
  });

  it('lance un essai et journalise une déconnexion', async () => {
    expect((await POST(req({ action: 'essai', fournisseur: 'microsoft', tenantId: TENANT, essai: 'dernier_mail' }))).status).toBe(200);
    expect(m.essai).toHaveBeenCalledWith(expect.objectContaining({ tenantId: TENANT, acteur: 'admin:a@v' }));
    const r = await POST(req({ action: 'deconnecter', fournisseur: 'microsoft', tenantId: TENANT }));
    expect(await r.json()).toEqual({ effacees: 1, revocation: 'sans_point' });
    expect(m.audit).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'fournisseur.deconnecte' }) }));
  });
});
