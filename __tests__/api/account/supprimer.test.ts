/**
 * POST /api/account/supprimer (VER-291) : la personne supprime son compte et révoque ses accès. Adresse retapée, preuve récente, refus net
 * s'il reste un abonnement ou une organisation partagée.
 */
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  preuve: vi.fn(async () => null as unknown),
  supprimer: vi.fn(async () => ({ userId: 'hub-1', actions: ['x'], apps: [{ app: 'crm', ok: true }] })),
  obstacle: vi.fn(async () => null as unknown),
  findUnique: vi.fn(async () => ({ id: 'u1', email: 'Alice@Exemple.fr', supabaseUserId: 'hub-1' })),
  members: vi.fn(async () => [] as { tenantId: string }[]),
  tenants: vi.fn(async () => [] as { id: string; name: string }[]),
  sub: vi.fn(async () => null as unknown),
}));

vi.mock('@/lib/auth/get-user', () => ({ requireUser: async () => ({ id: 'u1', email: 'alice@exemple.fr' }) }));
vi.mock('@/lib/auth/recent-auth', () => ({ PREUVE_COMPTE_S: 86400, denyIfImpersonated: async () => null, denyUnlessRecentAuth: m.preuve }));
vi.mock('@/lib/prisma', () => ({
  prisma: { user: { findUnique: m.findUnique }, subscription: { findFirst: m.sub }, tenant: { findMany: m.tenants }, tenantMember: { findMany: m.members } },
}));

const req = (corps: unknown) => new Request('https://app.veridian.site/api/account/supprimer', { method: 'POST', body: JSON.stringify(corps) });

describe('POST /api/account/supprimer', () => {
  beforeEach(() => vi.resetModules());

  async function route(avecVraiObstacle = false) {
    vi.doMock('@/lib/comptes/supprimer', async (orig) => {
      const vrai = await orig<typeof import('@/lib/comptes/supprimer')>();
      return { ...vrai, supprimerCompte: m.supprimer, obstacleSuppression: avecVraiObstacle ? vrai.obstacleSuppression : m.obstacle };
    });
    return (await import('@/app/api/account/supprimer/route')).POST;
  }

  it('adresse mal retapée : rien n\'est supprimé', async () => {
    const POST = await route();
    expect((await POST(req({ confirmation: 'bob@exemple.fr' }))).status).toBe(400);
    expect(m.supprimer).not.toHaveBeenCalled();
  });
  it('connexion trop ancienne : renvoyée se reconnecter, rien n\'est supprimé', async () => {
    m.preuve.mockResolvedValueOnce(NextResponse.json({ error: 'recent_auth_required', login_url: '/login?reauth=1' }, { status: 403 }));
    const POST = await route();
    expect((await POST(req({ confirmation: 'alice@exemple.fr' }))).status).toBe(403);
    expect(m.supprimer).not.toHaveBeenCalled();
  });
  it('abonnement en cours ou organisation partagée : refus 409 qui dit pourquoi', async () => {
    m.sub.mockResolvedValueOnce({ id: 's' });
    let POST = await route(true);
    let r = await POST(req({ confirmation: 'alice@exemple.fr' }));
    expect(r.status).toBe(409);
    expect((await r.json()).error).toBe('abonnement_actif');
    vi.resetModules();
    m.tenants.mockResolvedValueOnce([{ id: 't1', name: 'Atelier' }, { id: 't2', name: 'Perso' }]);
    m.members.mockResolvedValueOnce([{ tenantId: 't1' }]);
    POST = await route(true);
    r = await POST(req({ confirmation: 'alice@exemple.fr' }));
    expect(await r.json()).toMatchObject({ error: 'organisation_partagee', organisations: ['Atelier'] });
    expect(m.supprimer).not.toHaveBeenCalled();
  });
  it('confirmé (casse indifférente) : supprimé par le chemin commun, tracé comme geste de la personne', async () => {
    const POST = await route();
    const r = await POST(req({ confirmation: ' ALICE@exemple.fr ' }));
    expect(r.status).toBe(200);
    expect(m.supprimer).toHaveBeenCalledWith(expect.objectContaining({ action: 'compte.supprime', acteur: 'self', email: 'Alice@Exemple.fr' }));
  });
});
