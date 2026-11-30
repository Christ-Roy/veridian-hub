/**
 * VER-279 : POST /api/admin/users/create (donc `hub users:create`) sort un compte en `provisionne_max`, toutes les apps cochées.
 * La route tourne pour de vrai sur une base en mémoire ; seuls la création du user, l'auth et le journal sont simulés.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fausseBase } from '../../../lib/plans/fausse-base';

const m = vi.hoisted(() => ({ db: null as unknown, upsert: vi.fn(), audit: vi.fn(), updatePlan: vi.fn(async () => undefined) }));

vi.mock('@/lib/prisma', () => ({
  get prisma() {
    return m.db;
  },
}));
vi.mock('@/lib/admin/users', () => ({ upsertHubUser: (...a: unknown[]) => m.upsert(...a) }));
vi.mock('@/lib/admin/audit-log', () => ({ writeAuditLog: (...a: unknown[]) => m.audit(...a), resolveActor: () => 'token:ADMIN_SECRET' }));
vi.mock('@/lib/admin/authenticate', () => ({ authenticateAdmin: async () => ({ ok: true, sessionEmail: null }) }));
vi.mock('@/lib/notifuse/admin-helpers', () => ({ buildNotifuseClient: () => ({ updatePlan: m.updatePlan }) }));

const HUB = '22222222-2222-4222-8222-222222222222';
const cree = (email: string, created = true) => ({ userId: 'cuid-1', supabaseUserId: HUB, email, created, alreadyExisted: !created });
const poster = async (corps: unknown, ua = 'Veridian-Hub-CLI/1.0') => {
  const { POST } = await import('@/app/api/admin/users/create/route');
  return POST(new Request('http://x/api/admin/users/create', { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': ua }, body: JSON.stringify(corps) }) as never);
};

beforeEach(() => {
  m.db = fausseBase();
  m.upsert.mockReset();
  m.audit.mockReset();
});

describe('POST /api/admin/users/create : compte provisionné', () => {
  it('créé par le CLI : provisionne_max, origine cli, CRM, Analytics et Academy cochés, sans geste après', async () => {
    m.upsert.mockResolvedValueOnce(cree('client@exemple.fr'));
    const res = await poster({ email: 'client@exemple.fr', name: 'Client' });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.provisionne).toMatchObject({ plan: 'provisionne_max', origine: 'cli', apps: { twenty: 'pose', analytics: 'pose', academy: 'pose', builder: 'pose' } });
    const db = m.db as ReturnType<typeof fausseBase>;
    expect(db.tenants[0].metadata).toMatchObject({ plan_offert: 'provisionne_max', provisionne: { origine: 'cli' } });
    expect(db.lignes.filter((l) => l.enabled).map((l) => l.appKey).sort()).toEqual(['academy', 'analytics', 'builder', 'twenty']);
    expect(m.audit.mock.calls[0][1].payload.provisionne).toMatchObject({ plan: 'provisionne_max', origine: 'cli' });
  });

  it('créé depuis l\'admin (navigateur) : provisionne_max aussi, origine admin', async () => {
    m.upsert.mockResolvedValueOnce(cree('client@exemple.fr'));
    const json = await (await poster({ email: 'client@exemple.fr' }, 'Mozilla/5.0')).json();
    expect(json.provisionne).toMatchObject({ plan: 'provisionne_max', origine: 'admin' });
  });

  it('compte qui existait déjà : rien n\'est touché (migration à part)', async () => {
    m.upsert.mockResolvedValueOnce(cree('client@exemple.fr', false));
    const json = await (await poster({ email: 'client@exemple.fr' })).json();
    expect(json.provisionne).toEqual({ plan: null, raison: 'compte_existant' });
    expect((m.db as ReturnType<typeof fausseBase>).tenants).toHaveLength(0);
  });

  it('refus explicite (`--freemium`) et compte de batterie : freemium', async () => {
    m.upsert.mockResolvedValueOnce(cree('client@exemple.fr'));
    expect((await (await poster({ email: 'client@exemple.fr', provisionne: false })).json()).provisionne.plan).toBeNull();
    m.upsert.mockResolvedValueOnce(cree('e2e-sso-z@veridian.site'));
    expect((await (await poster({ email: 'e2e-sso-z@veridian.site' })).json()).provisionne.plan).toBeNull();
    expect((m.db as ReturnType<typeof fausseBase>).tenants).toHaveLength(0);
    m.upsert.mockResolvedValueOnce(cree('e2e-sso-z@veridian.site'));
    expect((await (await poster({ email: 'e2e-sso-z@veridian.site', provisionne: true })).json()).provisionne.plan).toBe('provisionne_max');
  });
});
