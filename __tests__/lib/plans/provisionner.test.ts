/**
 * VER-279 : un compte créé par la route admin (donc le CLI) sort en `provisionne_max`, toutes les apps cochées, sans geste après.
 * Base en mémoire : la marque est relue dans ce que la base garde, pas dans ce que la fonction annonce.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fausseBase } from './fausse-base';

const COMPTE = { hubUserId: '11111111-1111-4111-8111-111111111111', email: 'Client@Exemple.fr', name: 'Client' };
const MARQUE = { origine: 'cli' as const, par: 'token:ADMIN_SECRET' };

describe('provisionnerCompteMax', () => {
  beforeEach(() => vi.resetModules());

  it('compte neuf : tenant créé, marqué provisionne_max, Mail et Prospection en enterprise, CRM, Analytics et Academy cochés', async () => {
    const db = fausseBase();
    const { provisionnerCompteMax } = await import('@/lib/plans/provisionner');
    const r = await provisionnerCompteMax(db as never, COMPTE, MARQUE, { maintenant: () => new Date('2026-11-29T10:00:00Z') });
    expect(db.tenants).toHaveLength(1);
    const t = db.tenants[0];
    expect(t.userId).toBe(COMPTE.hubUserId);
    expect(t.metadata).toMatchObject({ plan_offert: 'provisionne_max', provisionne: { origine: 'cli', par: 'token:ADMIN_SECRET', le: '2026-11-29T10:00:00.000Z' }, notifuse_plan_source: 'provisionne_max' });
    expect([t.notifusePlan, t.prospectionPlan]).toEqual(['enterprise', 'enterprise']);
    expect(db.lignes.filter((l) => l.enabled).map((l) => l.appKey).sort()).toEqual(['academy', 'analytics', 'builder', 'twenty']);
    expect(r.plans).toEqual({ notifuse: 'a_la_creation', prospection: 'a_la_creation', analytics: 'a_la_creation', crm: 'a_la_creation', academy: 'a_la_creation', builder: 'a_la_creation' });
    // L'espace qui naîtra ensuite prend le plan offert :
    const { choisirPlanInitial } = await import('@/lib/plans/app-plan');
    expect(choisirPlanInitial(t.metadata, 'academy')).toEqual({ plan: 'entreprise', planSource: 'grant_manual' });
  });

  it('espaces déjà là : chaque app reçoit son plan offert en grant_manual ; une coupure explicite n\'est pas levée', async () => {
    const db = fausseBase({
      tenants: [{ id: 't-1', userId: COMPTE.hubUserId, slug: 'client', metadata: { crm: { workspace_id: 'w' }, academy: { workspace_id: 'a' } }, notifuseWorkspaceSlug: 'ws-1', prospectionProvisionedAt: new Date() }],
      lignes: [{ userId: COMPTE.hubUserId, appKey: 'analytics', enabled: false }, { userId: COMPTE.hubUserId, appKey: 'twenty', enabled: true }],
    });
    const notifuse = { updatePlan: vi.fn(async () => undefined) };
    const pousserProspection = vi.fn(async () => ({ ok: true as const }));
    const pousserApp = vi.fn(async () => ({ ok: true as const, previousPlan: 'free' }));
    const { provisionnerCompteMax } = await import('@/lib/plans/provisionner');
    const r = await provisionnerCompteMax(db as never, COMPTE, MARQUE, { notifuse, pousserProspection: pousserProspection as never, pousserApp: pousserApp as never });
    expect(notifuse.updatePlan).toHaveBeenCalledWith({ tenantId: 'ws-1', plan: 'enterprise', hubTenantId: 't-1' });
    expect(pousserProspection).toHaveBeenCalledWith(expect.objectContaining({ plan: 'enterprise', planSource: 'grant_manual', email: 'client@exemple.fr' }));
    expect(pousserApp.mock.calls.map((c) => (c as unknown as [unknown, { app: string; plan: string; planSource: string }])[1]).map((a) => `${a.app}:${a.plan}:${a.planSource}`)).toEqual([
      'crm:enterprise:grant_manual',
      'academy:entreprise:grant_manual',
    ]);
    expect(r.apps).toEqual({ twenty: 'deja', analytics: 'coupee', academy: 'pose', builder: 'pose' });
    expect(db.lignes.find((l) => l.appKey === 'analytics')?.enabled).toBe(false);
    expect(r.plans.analytics).toBe('a_la_creation');
  });

  it('un refus d\'app est rendu, il ne défait pas la marque', async () => {
    const db = fausseBase({ tenants: [{ id: 't-1', userId: COMPTE.hubUserId, slug: 'c', metadata: {}, notifuseWorkspaceSlug: 'ws', prospectionProvisionedAt: null }] });
    const notifuse = { updatePlan: vi.fn(async () => { throw new Error('HTTP 502'); }) };
    const { provisionnerCompteMax } = await import('@/lib/plans/provisionner');
    const r = await provisionnerCompteMax(db as never, COMPTE, MARQUE, { notifuse });
    expect(r.plans.notifuse).toBe('refus: HTTP 502');
    expect(db.tenants[0].metadata.plan_offert).toBe('provisionne_max');
  });
});
