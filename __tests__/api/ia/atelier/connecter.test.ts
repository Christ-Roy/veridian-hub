// @vitest-environment node
/**
 * « Connecter Claude » (VER-278) : seul l'utilisateur, à adresse prouvée, membre de l'espace, depuis le Hub même, sous son
 * plafond, fait naître l'atelier ; chaque demande est auditée. Le dispatch lui-même est éprouvé contre un Nomad simulé
 * (__tests__/lib/ia/atelier-dispatch.test.ts) ; ici, on vérifie qu'aucune requête refusée ne l'atteint.
 */
import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ contexte: vi.fn(), connecter: vi.fn(), etat: vi.fn(), audit: vi.fn(), espaces: vi.fn(), fermee: vi.fn(() => false) }));
vi.mock('@/lib/ia/contexte', () => ({ contexteUtilisateur: () => m.contexte() }));
vi.mock('@/lib/ia/atelier-dispatch', () => ({ connecterAtelier: (...a: unknown[]) => m.connecter(...a), etatAtelier: (...a: unknown[]) => m.etat(...a) }));
vi.mock('@/lib/ia/atelier', () => ({ adresseAtelierDuTenant: async () => undefined, premierEspaceOuvert: async () => null }));
vi.mock('@/lib/mcp/catalogue', () => ({ espacesDe: () => m.espaces() }));
vi.mock('@/lib/federation/session', () => ({ fermeeIci: async () => m.fermee(), reponseFermee: () => NextResponse.json({ error: 'organisation_fournisseur' }, { status: 403 }) }));
vi.mock('@/lib/admin/audit-log', () => ({ writeAuditLog: (...a: unknown[]) => m.audit(...a) }));
vi.mock('@/lib/prisma', () => ({ prisma: {} }));

import { GET, POST } from '@/app/api/ia/atelier/connecter/route';
import { connecterLimiter } from '@/lib/ia/atelier-limiteurs';

const U = '53245ae1-6bf8-4ec6-870f-32d75b7c0281';
const T = '359b76d5-bab7-4773-a889-cf4cf0248869';
const AUTRE = 'aaaaaaaa-0000-4000-8000-000000000000';
const req = (corps: unknown, entetes: Record<string, string> = { 'sec-fetch-site': 'same-origin', origin: 'https://app.veridian.site' }) =>
  new NextRequest('https://app.veridian.site/api/ia/atelier/connecter', { method: 'POST', body: JSON.stringify(corps), headers: entetes });

beforeEach(async () => {
  vi.clearAllMocks();
  await connecterLimiter.reset();
  m.fermee.mockReturnValue(false);
  m.contexte.mockResolvedValue({ hubUserId: U, email: 'r@x.io', qui: { preuve: { par: 'personne' } } });
  m.espaces.mockResolvedValue([{ id: T, nom: 'Mon espace' }]);
  m.connecter.mockResolvedValue({ ok: true, etat: 'naissance', job: 'hub-atelier/dispatch-1-x', dispatche: true });
  m.etat.mockResolvedValue('naissance');
});

describe('POST /api/ia/atelier/connecter', () => {
  it('membre prouvé : l\'atelier de SON espace naît, la demande est auditée', async () => {
    const r = await POST(req({ tenant_id: T }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ etat: 'naissance', tenant_id: T });
    expect(m.connecter).toHaveBeenCalledWith(expect.anything(), T, expect.any(Function));
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'ia.atelier.connecter', targetId: T, payload: expect.objectContaining({ dispatche: true }) }));
  });

  it('sans espace demandé : le sien', async () => {
    await POST(req({}));
    expect(m.connecter).toHaveBeenCalledWith(expect.anything(), T, expect.any(Function));
  });

  it('adresse non prouvée ou sans session : refus, aucun dispatch', async () => {
    m.contexte.mockResolvedValue(NextResponse.json({ error: 'adresse_non_prouvee' }, { status: 403 }));
    expect((await POST(req({ tenant_id: T }))).status).toBe(403);
    m.contexte.mockResolvedValue(NextResponse.json({ error: 'non_connecte' }, { status: 401 }));
    expect((await POST(req({ tenant_id: T }))).status).toBe(401);
    expect(m.connecter).not.toHaveBeenCalled();
  });

  it('espace dont il n\'est pas membre : 403 non_membre, aucun dispatch', async () => {
    const r = await POST(req({ tenant_id: AUTRE }));
    expect([r.status, (await r.json()).error]).toEqual([403, 'non_membre']);
    m.espaces.mockResolvedValue([]);
    expect((await POST(req({}))).status).toBe(403);
    expect(m.connecter).not.toHaveBeenCalled();
  });

  it('organisation fermée par son fournisseur d\'identité : refus', async () => {
    m.fermee.mockReturnValue(true);
    expect((await POST(req({ tenant_id: T }))).status).toBe(403);
    expect(m.connecter).not.toHaveBeenCalled();
  });

  it('origine étrangère (une autre app, même site) : 403, aucun dispatch', async () => {
    expect((await POST(req({ tenant_id: T }, { 'sec-fetch-site': 'same-site', origin: 'https://robert.crm.app.veridian.site' }))).status).toBe(403);
    expect((await POST(req({ tenant_id: T }, { origin: 'https://evil.example' }))).status).toBe(403);
    expect(m.connecter).not.toHaveBeenCalled();
  });

  it('plafond : la 11e demande en 10 minutes est refusée (429), sans dispatch', async () => {
    for (let i = 0; i < 10; i++) expect((await POST(req({ tenant_id: T }))).status).toBe(200);
    const r = await POST(req({ tenant_id: T }));
    expect(r.status).toBe(429);
    expect(m.connecter).toHaveBeenCalledTimes(10);
  });

  it('refus du dispatch (Nomad, capacité) : rendu tel quel et audité', async () => {
    m.connecter.mockResolvedValue({ ok: false, statut: 503, code: 'capacite_ateliers' });
    const r = await POST(req({ tenant_id: T }));
    expect([r.status, (await r.json()).error]).toEqual([503, 'capacite_ateliers']);
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ payload: { refus: 'capacite_ateliers' } }));
  });
});

describe('GET /api/ia/atelier/connecter', () => {
  it('rend l\'état sans rien créer', async () => {
    const r = await GET(new NextRequest(`https://app.veridian.site/api/ia/atelier/connecter?tenant_id=${T}`, { headers: { 'sec-fetch-site': 'same-origin' } }));
    expect(await r.json()).toEqual({ etat: 'naissance', tenant_id: T });
    expect(m.connecter).not.toHaveBeenCalled();
  });
  it('espace étranger : 403', async () => {
    const r = await GET(new NextRequest(`https://app.veridian.site/api/ia/atelier/connecter?tenant_id=${AUTRE}`));
    expect(r.status).toBe(403);
  });
});
