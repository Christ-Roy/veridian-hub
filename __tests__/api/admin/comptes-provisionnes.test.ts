/**
 * VER-279 : GET/POST /api/admin/comptes-provisionnes (`hub comptes provisionnes`). La liste n'écrit rien et ne montre aucune adresse
 * par défaut ; la migration exige `sauf_stripe`, simule par défaut, et ne touche jamais un abonné Stripe.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ provisionner: vi.fn(), audit: vi.fn(), comptes: [] as unknown[] }));

vi.mock('@/lib/prisma', () => ({ prisma: {} }));
vi.mock('@/lib/admin/authenticate', () => ({ authenticateAdmin: async () => ({ ok: true, sessionEmail: null }) }));
vi.mock('@/lib/admin/audit-log', () => ({ writeAuditLog: (...a: unknown[]) => m.audit(...a), resolveActor: () => 'token:ADMIN_SECRET' }));
vi.mock('@/lib/notifuse/admin-helpers', () => ({ buildNotifuseClient: () => ({ updatePlan: vi.fn() }) }));
vi.mock('@/lib/plans/provisionner', () => ({ provisionnerCompteMax: (...a: unknown[]) => m.provisionner(...a) }));
vi.mock('@/lib/plans/comptes-provisionnes', async (orig) => {
  const vrai = await orig<typeof import('@/lib/plans/comptes-provisionnes')>();
  return { ...vrai, lireComptesProvisionnes: async (_db: unknown, o: { adresses?: boolean } = {}) => (m.comptes as never[]).map((c: { email: string }) => (o.adresses ? c : { ...c, email: undefined })) };
});

const compte = (id: string, extra: Record<string, unknown> = {}) => ({
  hub_user_id: id,
  email: `${id}@exemple.fr`,
  preuve: 'journal',
  cree_le: '2026-10-01T00:00:00.000Z',
  tenant_id: `t-${id}`,
  plan_offert: null,
  plans: {},
  stripe: { en_cours: false, statuts: [] },
  ...extra,
});

const req = (methode: 'GET' | 'POST', url = 'http://x/api/admin/comptes-provisionnes', corps?: unknown) => {
  const r = new Request(url, { method: methode, headers: { 'content-type': 'application/json' }, ...(corps ? { body: JSON.stringify(corps) } : {}) }) as Request & { nextUrl: URL };
  Object.defineProperty(r, 'nextUrl', { value: new URL(url) });
  return r as never;
};

beforeEach(() => {
  m.provisionner.mockReset();
  m.audit.mockReset();
  m.comptes = [compte('h-libre'), compte('h-abonne', { stripe: { en_cours: true, statuts: ['active'] } }), compte('h-deja', { plan_offert: 'provisionne_max' })];
  m.provisionner.mockResolvedValue({ tenantId: 't-h-libre', origine: 'admin', plans: {}, apps: {} });
});

describe('GET : liste en lecture seule', () => {
  it('aucune adresse par défaut, les identifiants et les marques Stripe ; rien n\'est écrit', async () => {
    const { GET } = await import('@/app/api/admin/comptes-provisionnes/route');
    const json = await (await GET(req('GET'))).json();
    expect(JSON.stringify(json)).not.toMatch(/@exemple/);
    expect(json).toMatchObject({ total: 3, avec_stripe_en_cours: 1, deja_provisionne_max: 1 });
    expect(m.provisionner).not.toHaveBeenCalled();
    expect(m.audit).not.toHaveBeenCalled();
  });
  it('`?adresses=1` : les adresses, pour la parente', async () => {
    const { GET } = await import('@/app/api/admin/comptes-provisionnes/route');
    expect(JSON.stringify(await (await GET(req('GET', 'http://x/api/admin/comptes-provisionnes?adresses=1'))).json())).toMatch(/h-libre@exemple\.fr/);
  });
});

describe('POST : migration', () => {
  it('sans sauf_stripe : 400, rien n\'est écrit', async () => {
    const { POST } = await import('@/app/api/admin/comptes-provisionnes/route');
    expect((await POST(req('POST', undefined, { migrer: true }))).status).toBe(400);
    expect((await POST(req('POST', undefined, { migrer: true, sauf_stripe: false, appliquer: true }))).status).toBe(400);
    expect(m.provisionner).not.toHaveBeenCalled();
  });
  it('simulation par défaut : le plan, sans adresse, sans écriture', async () => {
    const { POST } = await import('@/app/api/admin/comptes-provisionnes/route');
    const json = await (await POST(req('POST', undefined, { migrer: true, sauf_stripe: true }))).json();
    expect(json).toMatchObject({ simulation: true, a_migrer: ['h-libre'] });
    expect(json.sautes.map((s: { hub_user_id: string; raison: string }) => `${s.hub_user_id}:${s.raison}`)).toEqual(['h-abonne:stripe_en_cours', 'h-deja:deja_provisionne']);
    expect(JSON.stringify(json)).not.toMatch(/@exemple/);
    expect(m.provisionner).not.toHaveBeenCalled();
  });
  it('exclure : le compte exclu n\'est jamais provisionné, même sans abonnement (organisation hors chantier)', async () => {
    m.comptes.push(compte('h-asd'));
    const { POST } = await import('@/app/api/admin/comptes-provisionnes/route');
    const json = await (await POST(req('POST', undefined, { migrer: true, sauf_stripe: true, appliquer: true, exclure: ['h-asd'] }))).json();
    expect(m.provisionner.mock.calls.map((c) => (c[1] as { hubUserId: string }).hubUserId)).toEqual(['h-libre']);
    expect(json.sautes).toContainEqual({ hub_user_id: 'h-asd', raison: 'exclu' });
  });
  it('exclure un compte absent du relevé : 400, rien n\'est migré (une faute de frappe ne laisse rien passer)', async () => {
    const { POST } = await import('@/app/api/admin/comptes-provisionnes/route');
    const r = await POST(req('POST', undefined, { migrer: true, sauf_stripe: true, appliquer: true, exclure: ['h-libre', 'h-faute'] }));
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({ error: 'exclusion_inconnue', inconnus: ['h-faute'] });
    expect(m.provisionner).not.toHaveBeenCalled();
  });
  it('appliquer : seul le compte sans abonnement est provisionné ; l\'abonné Stripe jamais', async () => {
    const { POST } = await import('@/app/api/admin/comptes-provisionnes/route');
    const json = await (await POST(req('POST', undefined, { migrer: true, sauf_stripe: true, appliquer: true }))).json();
    expect(m.provisionner).toHaveBeenCalledTimes(1);
    expect(m.provisionner.mock.calls[0][1]).toEqual({ hubUserId: 'h-libre', email: 'h-libre@exemple.fr' });
    expect(m.provisionner.mock.calls.some((c) => (c[1] as { hubUserId: string }).hubUserId === 'h-abonne')).toBe(false);
    expect(json.migres).toEqual([expect.objectContaining({ hub_user_id: 'h-libre', ok: true })]);
    expect(JSON.stringify(m.audit.mock.calls)).not.toMatch(/@exemple/);
    expect(JSON.stringify(json)).not.toMatch(/@exemple/);
  });
});
