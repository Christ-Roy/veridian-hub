// @vitest-environment node
/** VER-279 : un espace d'app qui naît chez un compte provisionné reçoit son plan max ; un curieux, rien. */
import { describe, expect, it, vi } from 'vitest';

import { poserPlanALaNaissance } from '@/lib/plans/plan-naissance';

const db = {} as never;
const ok = vi.fn(async () => ({ ok: true as const, previousPlan: null }));

describe('poserPlanALaNaissance', () => {
  it('compte provisionné : le plan max de l\'app part, en grant_manual (Academy : « entreprise »)', async () => {
    ok.mockClear();
    const t = { id: 't-1', metadata: { plan_offert: 'provisionne_max' } };
    expect(await poserPlanALaNaissance(db, t, 'analytics', { pousser: ok as never })).toBe('pose');
    expect(await poserPlanALaNaissance(db, t, 'academy', { pousser: ok as never })).toBe('pose');
    expect(ok.mock.calls.map((c) => (c as unknown[])[1])).toEqual([
      expect.objectContaining({ tenantId: 't-1', app: 'analytics', plan: 'enterprise', planSource: 'grant_manual' }),
      expect.objectContaining({ tenantId: 't-1', app: 'academy', plan: 'entreprise', planSource: 'grant_manual' }),
    ]);
  });
  it('curieux (aucun plan offert) ou autre plan offert : rien ne part', async () => {
    ok.mockClear();
    expect(await poserPlanALaNaissance(db, { id: 't', metadata: {} }, 'crm', { pousser: ok as never })).toBe('non_concerne');
    expect(await poserPlanALaNaissance(db, { id: 't', metadata: { plan_offert: 'internal' } }, 'crm', { pousser: ok as never })).toBe('non_concerne');
    expect(ok).not.toHaveBeenCalled();
  });
  it('plan déjà posé : rien ne repart', async () => {
    ok.mockClear();
    const t = { id: 't', metadata: { plan_offert: 'provisionne_max', crm_plan: 'enterprise', crm_plan_source: 'grant_manual' } };
    expect(await poserPlanALaNaissance(db, t, 'crm', { pousser: ok as never })).toBe('deja');
    expect(ok).not.toHaveBeenCalled();
  });
  it('refus de l\'app : nommé et journalisé, jamais levé', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const non = vi.fn(async () => ({ ok: false as const, error: 'crm_503' }));
    expect(await poserPlanALaNaissance(db, { id: 't-2', metadata: { plan_offert: 'provisionne_max' } }, 'crm', { pousser: non as never })).toBe('refus: crm_503');
    expect(err.mock.calls.some((c) => String(c[0]).includes('[plans][naissance] refus'))).toBe(true);
    err.mockRestore();
  });
});
