// @vitest-environment node
/** Veridian Builder, app à espace (CONTRAT-HUB §5.1) : provision signée, plan max poussé, retour accepté, inactive sans config. */
import { describe, expect, it, vi } from 'vitest';

import { ESPACE_APPS, ensureAppWorkspace, provisionAppWorkspace } from '@/lib/apps/espace-app';
import { etatApps } from '@/lib/apps/apps-ouvertes';
import { parseNext } from '@/lib/auth/bounce-next';
import { listSupportedApps } from '@/lib/auth/bounce-apps';
import { poserPlanALaNaissance } from '@/lib/plans/plan-naissance';
import { exigeV1, exigeV2 } from '../hmac/aide-v2';

const env = { BUILDER_API_URL: 'https://builder.app.veridian.site', BUILDER_HUB_API_SECRET: 's' } as never;
const db = { tenant: { findFirst: async () => ({ id: 't-1' }), findUnique: async () => ({ id: 't-1', name: 'ACME', metadata: {} }), update: async () => ({}) }, tenantApp: { upsert: async () => ({}) }, $executeRaw: async () => 1 } as never;

describe('Veridian Builder, app à espace', () => {
  it('déclarée comme une app à espace, clé d\'activation builder', () => {
    expect(ESPACE_APPS.builder).toMatchObject({ app: 'builder', appKey: 'builder' });
  });

  it('inactive sans URL ni secret : provision refusée, nommée not_configured, aucun appel', async () => {
    const f = vi.fn(async () => new Response('{}')) as never;
    expect(await provisionAppWorkspace(ESPACE_APPS.builder, { tenantId: 't-1', hubUserId: 'h', email: 'a@x.io', workspaceName: 'ACME' }, { env: {} as never, fetchImpl: f })).toEqual({ ok: false, error: 'builder_not_configured' });
    expect(f).not.toHaveBeenCalled();
    expect(etatApps({ tenant: null, activees: new Set(['builder']), env: {} as never }).builder).toBe(false);
    expect(etatApps({ tenant: null, activees: new Set(['builder']), env }).builder).toBe(true);
    // Une seule des deux variables ne suffit pas : pas d'app à moitié branchée.
    expect(etatApps({ tenant: null, activees: new Set(['builder']), env: { BUILDER_API_URL: 'https://builder.app.veridian.site' } as never }).builder).toBe(false);
    expect(etatApps({ tenant: null, activees: new Set(['builder']), env: { BUILDER_HUB_API_SECRET: 's' } as never }).builder).toBe(false);
  });

  it('déclarée au Hub : l\'app figure dans les apps servies par le rebond (prepare)', () => {
    expect(listSupportedApps()).toContain('builder');
  });

  it('provision : POST signé en v2 quand HMAC_V2_APPS nomme builder (la prod ne le nomme pas encore)', async () => {
    const vus: { url: string; h: Record<string, string>; corps: string }[] = [];
    const f = (async (url: string, init: RequestInit) => {
      vus.push({ url, h: init.headers as Record<string, string>, corps: String(init.body) });
      return new Response(JSON.stringify({ workspace_id: 'ws', created: true }), { status: 200 });
    }) as never;
    vi.stubEnv('HMAC_V2_APPS', 'builder');
    try {
      await ensureAppWorkspace(ESPACE_APPS.builder, db, { hubUserId: 'h', email: 'a@x.io' }, { env, fetchImpl: f });
    } finally {
      vi.unstubAllEnvs();
    }
    expect(vus).toHaveLength(1);
    exigeV2(vus[0].h, 's', 'POST', vus[0].url, vus[0].corps);
    expect(vus[0].url).toBe('https://builder.app.veridian.site/api/tenants/provision');
  });

  it('provision sans HMAC_V2_APPS : v1, comme les autres apps', async () => {
    const vus: { h: Record<string, string>; corps: string }[] = [];
    const f = (async (_u: string, init: RequestInit) => {
      vus.push({ h: init.headers as Record<string, string>, corps: String(init.body) });
      return new Response(JSON.stringify({ workspace_id: 'ws', created: true }), { status: 200 });
    }) as never;
    await ensureAppWorkspace(ESPACE_APPS.builder, db, { hubUserId: 'h', email: 'a@x.io' }, { env, fetchImpl: f });
    exigeV1(vus[0].h, 's', vus[0].corps);
  });

  it('compte provisionné : son plan max part à la naissance de l\'espace Builder (enterprise, en grant_manual)', async () => {
    const pousser = vi.fn(async () => ({ ok: true as const, previousPlan: null }));
    const t = { id: 't-1', metadata: { plan_offert: 'provisionne_max' } };
    expect(await poserPlanALaNaissance(db, t, 'builder', { pousser: pousser as never })).toBe('pose');
    expect(pousser.mock.calls[0][1]).toMatchObject({ tenantId: 't-1', app: 'builder', plan: 'enterprise', planSource: 'grant_manual' });
  });

  it('retour : une adresse du Builder est acceptée (Connecter Claude, rebond), celle d\'un hôte inconnu refusée', () => {
    expect(parseNext('https://builder.app.veridian.site/projets', 'prod')).toMatchObject({ app: 'builder' });
    expect(parseNext('https://evil.example.com/projets', 'prod')).toBeNull();
  });
});
