/**
 * Le moteur abonnement ne parle qu'à l'atelier de l'espace (décision A, docs/MON-IA.md), dont l'utilisateur est membre ;
 * « ouvert » = un atelier né et vivant (VER-278), plus de liste à la main.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ contexte: vi.fn(), atelier: vi.fn(), fermee: vi.fn(() => false) }));
vi.mock('@/lib/ia/contexte', () => ({ contexteUtilisateur: () => m.contexte() }));
vi.mock('@/lib/ia/atelier', async (orig) => ({ ...(await orig<typeof import('@/lib/ia/atelier')>()), appelerAtelier: (...a: unknown[]) => m.atelier(...a) }));
vi.mock('@/lib/federation/session', () => ({ fermeeIci: async () => m.fermee(), reponseFermee: () => new Response(JSON.stringify({ error: 'organisation_fournisseur' }), { status: 403 }) }));
vi.mock('@/lib/admin/audit-log', () => ({ writeAuditLog: vi.fn() }));
const t = vi.hoisted(() => ({ tenants: [] as { id: string; userId: string; metadata: unknown }[] }));
vi.mock('@/lib/mcp/catalogue', () => ({ espacesDe: async (_db: unknown, hubUserId: string) => t.tenants.filter((x) => x.userId === hubUserId).map((x) => ({ id: x.id, nom: 'E' })) }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    iaBranchement: { upsert: vi.fn(), deleteMany: vi.fn() },
    tenant: { findUnique: async ({ where }: { where: { id: string } }) => t.tenants.find((x) => x.id === where.id) ?? null, findMany: async () => [] },
  },
}));

import { POST } from '@/app/api/ia/abonnement/route';

const ROBERT = '53245ae1-6bf8-4ec6-870f-32d75b7c0281';
const ESPACE = '359b76d5-bab7-4773-a889-cf4cf0248869';
const req = (corps: unknown) => new NextRequest('https://app.veridian.site/api/ia/abonnement', { method: 'POST', body: JSON.stringify(corps) });
const contexte = (hubUserId: string) => ({ hubUserId, email: 'r@x.io', qui: { preuve: { par: 'personne' } } });

beforeEach(() => {
  vi.clearAllMocks();
  // Seul l'espace de Robert a son atelier (service hub-atelier-<8 premiers caractères>).
  const dir = mkdtempSync(path.join(tmpdir(), 'ateliers-'));
  writeFileSync(path.join(dir, 'ateliers'), 'hub-atelier-359b76d5 http://atelier.test\n');
  process.env.ATELIER_PAR_TENANT_FICHIER = path.join(dir, 'ateliers');
  process.env.ATELIER_SECRET = 's'.repeat(40);
  t.tenants = [{ id: ESPACE, userId: ROBERT, metadata: {} }];
  m.atelier.mockResolvedValue(new Response(JSON.stringify({ url: 'https://claude.com/cai/oauth/authorize?x' }), { status: 200 }));
});

describe('POST /api/ia/abonnement', () => {
  it('un compte sans espace : 403, l\'atelier n\'est pas appelé', async () => {
    m.contexte.mockResolvedValue(contexte('7aa7d4b4-3515-4101-9119-5bc2e6c9a651'));
    const r = await POST(req({ action: 'debut' }));
    expect(r.status).toBe(403);
    expect(m.atelier).not.toHaveBeenCalled();
  });

  it('un espace dont il n\'est pas membre : 403 non_membre', async () => {
    m.contexte.mockResolvedValue(contexte(ROBERT));
    const r = await POST(req({ action: 'debut', tenant_id: 'aaaaaaaa-0000-4000-8000-000000000000' }));
    expect(r.status).toBe(403);
    expect((await r.json()).error).toBe('non_membre');
    expect(m.atelier).not.toHaveBeenCalled();
  });

  it('atelier né dans son espace : la connexion démarre chez Anthropic, sans aucune ouverture à la main', async () => {
    m.contexte.mockResolvedValue(contexte(ROBERT));
    const r = await POST(req({ action: 'debut', tenant_id: ESPACE }));
    expect(r.status).toBe(200);
    expect(m.atelier).toHaveBeenCalledWith('/connexion/debut', { hubUserId: ROBERT }, { tenantId: ESPACE });
  });

  it('atelier injoignable (la requête a pu arriver) : 503 nommé (jamais 502 : Cloudflare le remplace), et le journal dit la cause et l\'atelier (jamais un échec muet)', async () => {
    m.contexte.mockResolvedValue(contexte(ROBERT));
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    m.atelier.mockRejectedValueOnce(Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNRESET' } }));
    const r = await POST(req({ action: 'debut', tenant_id: ESPACE }));
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ error: 'atelier_injoignable' });
    expect(m.atelier).toHaveBeenCalledTimes(1);
    const ligne = err.mock.calls.map((c) => String(c[0])).find((l) => l.includes('[ia][atelier] injoignable'));
    expect(ligne).toBeTruthy();
    expect(JSON.parse(ligne!)).toMatchObject({ action: 'debut', cause: 'ECONNRESET', t8: ESPACE.slice(0, 8) });
    err.mockRestore();
  });

  it('atelier qui redémarre (connexion refusée puis réponse) : le Hub patiente, la connexion démarre (Robert, 30/11)', async () => {
    m.contexte.mockResolvedValue(contexte(ROBERT));
    m.atelier.mockRejectedValueOnce(Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } }));
    const r = await POST(req({ action: 'debut', tenant_id: ESPACE }));
    expect([r.status, (await r.json()).url]).toEqual([200, 'https://claude.com/cai/oauth/authorize?x']);
    expect(m.atelier).toHaveBeenCalledTimes(2);
  }, 10_000);

  it('atelier fermé puis désinscrit (« Débrancher et fermer » puis « Connecter Claude ») : 409 atelier_a_renaitre, l\'écran le fait renaître', async () => {
    m.contexte.mockResolvedValue(contexte(ROBERT));
    m.atelier
      .mockRejectedValueOnce(Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } }))
      .mockRejectedValueOnce(new Error('atelier_non_configure'));
    const r = await POST(req({ action: 'debut', tenant_id: ESPACE }));
    expect([r.status, await r.json()]).toEqual([409, { error: 'atelier_a_renaitre' }]);
  }, 10_000);

  it('coupé par un admin : refusé, atelier vivant ou non', async () => {
    t.tenants = [{ id: ESPACE, userId: ROBERT, metadata: { ia_atelier: { coupe: true } } }];
    m.contexte.mockResolvedValue(contexte(ROBERT));
    expect((await POST(req({ action: 'debut' }))).status).toBe(403);
    expect(m.atelier).not.toHaveBeenCalled();
  });

  it('espace sans atelier né (ou fermé à l\'instant), sans coupure : 409 atelier_a_renaitre, l\'écran le fait naître ; l\'atelier d\'un autre n\'est jamais appelé', async () => {
    t.tenants = [{ id: 'aaaaaaaa-0000-4000-8000-000000000000', userId: ROBERT, metadata: {} }];
    m.contexte.mockResolvedValue(contexte(ROBERT));
    const r = await POST(req({ action: 'debut' }));
    expect([r.status, (await r.json()).error]).toEqual([409, 'atelier_a_renaitre']);
    expect(m.atelier).not.toHaveBeenCalled();
  });

  it('espace sans atelier, pour un code : 403 abonnement_ferme (jamais un code envoyé ailleurs)', async () => {
    t.tenants = [{ id: 'aaaaaaaa-0000-4000-8000-000000000000', userId: ROBERT, metadata: {} }];
    m.contexte.mockResolvedValue(contexte(ROBERT));
    const r = await POST(req({ action: 'code', code: 'x' }));
    expect([r.status, (await r.json()).error]).toEqual([403, 'abonnement_ferme']);
    expect(m.atelier).not.toHaveBeenCalled();
  });

  it('coupé par un admin, au début de la connexion : 403 abonnement_ferme, jamais « à faire renaître »', async () => {
    t.tenants = [{ id: 'aaaaaaaa-0000-4000-8000-000000000000', userId: ROBERT, metadata: { ia_atelier: { coupe: true } } }];
    m.contexte.mockResolvedValue(contexte(ROBERT));
    const r = await POST(req({ action: 'debut' }));
    expect([r.status, (await r.json()).error]).toEqual([403, 'abonnement_ferme']);
  });
});
