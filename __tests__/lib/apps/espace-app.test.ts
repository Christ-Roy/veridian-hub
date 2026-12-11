// @vitest-environment node
/** L'espace d'une app qui s'ouvre : la liaison par défaut d'une organisation neuve suit le CRM, et ne le fait jamais échouer. */
import { beforeEach, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ abonner: vi.fn(), naissance: vi.fn() }));
vi.mock('@/lib/evenements/naissance', () => ({ abonnerParDefaut: (...a: unknown[]) => m.abonner(...a) }));
vi.mock('@/lib/plans/plan-naissance', () => ({ poserPlanALaNaissance: (...a: unknown[]) => m.naissance(...a) }));

import { ensureAppWorkspace, ESPACE_APPS } from '@/lib/apps/espace-app';
import { exigeV1, exigeV2 } from '../hmac/aide-v2';
import { fausseBase } from '../plans/fausse-base';

const env = { CRM_API_URL: 'https://crm.test', CRM_HUB_API_SECRET: 's', ACADEMY_API_URL: 'https://a.test', ACADEMY_HUB_API_SECRET: 's' } as never;
const db = { tenant: { findFirst: async () => ({ id: 't-1' }), findUnique: async () => ({ id: 't-1', name: 'ACME', metadata: {} }), update: async () => ({}) }, tenantApp: { upsert: async () => ({}) }, $executeRaw: async () => 1 } as never;
const ouvrir = (cle: 'crm' | 'academy', statut = 200) => ensureAppWorkspace(ESPACE_APPS[cle], db, { hubUserId: 'h', email: 'a@x.io' }, { env, fetchImpl: (async () => new Response(JSON.stringify({ workspace_id: 'ws', created: true }), { status: statut })) as never });
beforeEach(() => { vi.clearAllMocks(); m.abonner.mockResolvedValue('sans_objet'); m.naissance.mockResolvedValue('non_concerne'); });

it('VER-279 : l\'espace créé, son plan à la naissance est demandé pour ce tenant et cette app (compte provisionné en max)', async () => {
  await ouvrir('crm');
  await ouvrir('academy');
  expect(m.naissance.mock.calls.map((c) => [(c[1] as { id: string }).id, c[2]])).toEqual([['t-1', 'crm'], ['t-1', 'academy']]);
});

it('le CRM ouvert : son organisation est vue, une fois', async () => {
  expect((await ouvrir('crm')).ok).toBe(true);
  expect(m.abonner.mock.calls.map((c) => c[1])).toEqual(['t-1']);
});
it('une autre app, ou un CRM qui refuse : rien', async () => {
  await ouvrir('academy');
  expect((await ouvrir('crm', 502)).ok).toBe(false);
  expect(m.abonner).not.toHaveBeenCalled();
});

it('signature : le POST d\'ouverture part en v2 quand HMAC_V2_APPS nomme l\'app, en v1 sinon', async () => {
  const vus: { url: string; h: Record<string, string>; corps: string }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    vus.push({ url, h: init.headers as Record<string, string>, corps: String(init.body) });
    return new Response(JSON.stringify({ workspace_id: 'ws', created: true }), { status: 200 });
  }) as never;
  vi.stubEnv('HMAC_V2_APPS', 'crm');
  try {
    await ensureAppWorkspace(ESPACE_APPS.crm, db, { hubUserId: 'h', email: 'a@x.io' }, { env, fetchImpl: f });
    await ensureAppWorkspace(ESPACE_APPS.academy, db, { hubUserId: 'h', email: 'a@x.io' }, { env, fetchImpl: f });
  } finally {
    vi.unstubAllEnvs();
  }
  const [crmCall, academieCall] = vus;
  exigeV2(crmCall.h, 's', 'POST', crmCall.url, crmCall.corps);
  exigeV1(academieCall.h, 's', academieCall.corps);
});

it('compte d\'épreuve : Academy et le CRM reçoivent un nom d\'espace préfixé e2e-, un client garde « ACME »', async () => {
  const noms: string[] = [];
  const f = (async (_u: string, init: RequestInit) => { noms.push(JSON.parse(String(init.body)).workspace_name); return new Response(JSON.stringify({ workspace_id: 'ws', created: true }), { status: 200 }); }) as never;
  await ensureAppWorkspace(ESPACE_APPS.academy, db, { hubUserId: 'h', email: 'e2e-sso-moteur-1@veridian.site' }, { env, fetchImpl: f });
  await ensureAppWorkspace(ESPACE_APPS.crm, db, { hubUserId: 'h', email: 'e2e-sso-moteur-1@veridian.site' }, { env, fetchImpl: f });
  await ensureAppWorkspace(ESPACE_APPS.crm, db, { hubUserId: 'h', email: 'a@x.io' }, { env, fetchImpl: f });
  expect(noms).toEqual(['e2e-ACME', 'e2e-ACME', 'ACME']);
});

it('base injectée sans $executeRaw : l\'ouverture échoue franchement, jamais de metadata réécrite en entier (26/11)', async () => {
  const update = vi.fn(async () => ({}));
  const sans = { tenant: { findFirst: async () => ({ id: 't-1' }), findUnique: async () => ({ id: 't-1', name: 'ACME', metadata: {} }), update }, tenantApp: { upsert: async () => ({}) } } as never;
  await expect(ensureAppWorkspace(ESPACE_APPS.crm, sans, { hubUserId: 'h', email: 'a@x.io' }, { env, fetchImpl: (async () => new Response(JSON.stringify({ workspace_id: 'ws', created: true }), { status: 200 })) as never })).rejects.toThrow();
  expect(update.mock.calls.some((c) => JSON.stringify(c).includes('metadata'))).toBe(false);
});

// VER-279 (29/11) : le plan à la naissance d'un espace. Base en mémoire : ce que la base garde, pas ce que la fonction annonce.

const appelsVers = () => {
  const vus: { url: string; corps: Record<string, unknown> }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    vus.push({ url, corps: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify(url.endsWith('/update-plan') ? { previous_plan: 'free' } : { workspace_id: 'ws', created: true }), { status: 200 });
  }) as never;
  return { vus, f };
};

it('curieux : l\'espace naît en free, le Hub le NOTE (source freemium) sans rien pousser, jamais grant_manual', async () => {
  const base = fausseBase({ tenants: [{ id: 't-1', userId: 'h', slug: 'a', metadata: {}, notifuseWorkspaceSlug: null, prospectionProvisionedAt: null }] });
  const { vus, f } = appelsVers();
  expect((await ensureAppWorkspace(ESPACE_APPS.crm, base as never, { hubUserId: 'h', email: 'a@x.io' }, { env, fetchImpl: f })).ok).toBe(true);
  expect(vus.map((v) => v.url)).toEqual(['https://crm.test/api/tenants/provision']);
  expect(vus[0].corps.plan).toBe('free');
  expect(base.tenants[0].metadata).toMatchObject({ crm_plan: 'free', crm_plan_source: 'freemium' });
  expect(JSON.stringify(base.tenants[0].metadata)).not.toContain('grant_manual');
});

it('compte provisionné : l\'espace reçoit son plan offert (CRM enterprise, Academy entreprise), en grant_manual', async () => {
  const meta = { plan_offert: 'provisionne_max', provisionne: { origine: 'cli', par: 'x', le: '2026-11-29T00:00:00Z' } };
  for (const [cle, attendu] of [['crm', 'enterprise'], ['academy', 'entreprise']] as const) {
    const base = fausseBase({ tenants: [{ id: 't-1', userId: 'h', slug: 'a', metadata: { ...meta }, notifuseWorkspaceSlug: null, prospectionProvisionedAt: null }] });
    const { vus, f } = appelsVers();
    await ensureAppWorkspace(ESPACE_APPS[cle], base as never, { hubUserId: 'h', email: 'a@x.io' }, { env, fetchImpl: f });
    const plan = vus.find((v) => v.url.endsWith('/api/tenants/update-plan'));
    expect(plan?.corps, cle).toMatchObject({ plan: attendu, plan_source: 'grant_manual' });
    expect(base.tenants[0].metadata).toMatchObject({ [`${cle}_plan`]: attendu, [`${cle}_plan_source`]: 'grant_manual' });
  }
});
