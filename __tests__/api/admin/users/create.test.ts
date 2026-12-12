/**
 * Tests pour POST /api/admin/users/create
 *
 * Couvre :
 *  - 401 sans auth
 *  - 200 avec x-admin-secret valide
 *  - 200 avec session admin
 *  - 400 sur payload invalide (email mal formé, name trop long)
 *  - Idempotence : appel 2 → already_existed=true
 *  - Audit log écrit
 *  - **race condition** : upsertHubUser retourne raceConditionResolved=true
 *    → route renvoie 200 + already_existed=true (jamais 500)
 *  - upsertHubUser throw une erreur DB non-race → route propage l'erreur
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const upsertHubUserMock = vi.fn();
const writeAuditLogMock = vi.fn();
const authenticateAdminMock = vi.fn();

vi.mock('@/lib/admin/users', () => ({
  upsertHubUser: (...args: unknown[]) => upsertHubUserMock(...args),
}));
vi.mock('@/lib/admin/audit-log', () => ({
  writeAuditLog: (...args: unknown[]) => writeAuditLogMock(...args),
  resolveActor: () => 'token:ADMIN_SECRET',
}));
vi.mock('@/lib/admin/authenticate', () => ({
  authenticateAdmin: (...args: unknown[]) => authenticateAdminMock(...args),
}));
const updateManyMock = vi.hoisted(() => vi.fn(async () => ({ count: 1 })));
vi.mock('@/lib/prisma', () => ({ prisma: { user: { updateMany: updateManyMock } } }));
const assurerMock = vi.hoisted(() => vi.fn(async () => 't-org'));
vi.mock('@/lib/tenants/assurer', () => ({ assurerTenantHub: assurerMock }));
// La provision en max (VER-279) a son épreuve : create-provisionne.test.ts.
vi.mock('@/lib/plans/provisionner', () => ({ provisionnerCompteMax: vi.fn(async () => ({ tenantId: 't', origine: 'admin', plans: {}, apps: {} })) }));
vi.mock('@/lib/notifuse/admin-helpers', () => ({ buildNotifuseClient: () => ({ updatePlan: vi.fn() }) }));

const ORIG_SECRET = process.env.ADMIN_SECRET;

const authOK = { ok: true, sessionEmail: null };
const authDenied401 = {
  ok: false,
  response: new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 }),
};
const authDenied403 = {
  ok: false,
  response: new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 }),
};

beforeEach(() => {
  upsertHubUserMock.mockReset();
  writeAuditLogMock.mockReset();
  authenticateAdminMock.mockReset();
  // Default : auth passe. Les tests qui veulent tester le refus override.
  authenticateAdminMock.mockResolvedValue(authOK);
  process.env.ADMIN_SECRET = 'admin-test-secret';
});

const makeReq = (
  body: unknown,
  headers: Record<string, string> = {}
) =>
  new Request('http://x/api/admin/users/create', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

describe('POST /api/admin/users/create', () => {
  it('retourne 401 sans auth', async () => {
    authenticateAdminMock.mockResolvedValueOnce(authDenied401);
    const { POST } = await import('@/app/api/admin/users/create/route');
    const res = await POST(makeReq({ email: 'a@x.com' }) as never);
    expect(res.status).toBe(401);
    expect(upsertHubUserMock).not.toHaveBeenCalled();
  });

  it('passe avec x-admin-secret valide', async () => {
    upsertHubUserMock.mockResolvedValueOnce({
      userId: 'u1',
      supabaseUserId: 'uuid-1',
      email: 'a@x.com',
      created: true,
      alreadyExisted: false,
    });
    writeAuditLogMock.mockResolvedValueOnce(undefined);

    const { POST } = await import('@/app/api/admin/users/create/route');
    const res = await POST(
      makeReq(
        { email: 'a@x.com', name: 'Alice' },
        { 'x-admin-secret': 'admin-test-secret' }
      ) as never
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      user_id: 'u1',
      supabase_user_id: 'uuid-1',
      email: 'a@x.com',
      created: true,
      already_existed: false,
    });
    expect(writeAuditLogMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'admin.user.create',
        targetType: 'user',
        targetId: 'u1',
      })
    );
  });

  it('refuse 401 avec x-admin-secret incorrect (et pas de session)', async () => {
    authenticateAdminMock.mockResolvedValueOnce(authDenied401);
    const { POST } = await import('@/app/api/admin/users/create/route');
    const res = await POST(
      makeReq({ email: 'a@x.com' }, { 'x-admin-secret': 'wrong' }) as never
    );
    expect(res.status).toBe(401);
  });

  it('passe avec session admin', async () => {
    authenticateAdminMock.mockResolvedValueOnce({
      ok: true,
      sessionEmail: 'robert@veridian.site',
    });
    upsertHubUserMock.mockResolvedValueOnce({
      userId: 'u1',
      supabaseUserId: 'uuid-1',
      email: 'a@x.com',
      created: true,
      alreadyExisted: false,
    });

    const { POST } = await import('@/app/api/admin/users/create/route');
    const res = await POST(makeReq({ email: 'a@x.com' }) as never);
    expect(res.status).toBe(200);
  });

  it('403 si session non-admin', async () => {
    authenticateAdminMock.mockResolvedValueOnce(authDenied403);
    const { POST } = await import('@/app/api/admin/users/create/route');
    const res = await POST(makeReq({ email: 'a@x.com' }) as never);
    expect(res.status).toBe(403);
  });

  it('400 sur payload invalide (email mal formé)', async () => {
    const { POST } = await import('@/app/api/admin/users/create/route');
    const res = await POST(
      makeReq(
        { email: 'pas-un-email' },
        { 'x-admin-secret': 'admin-test-secret' }
      ) as never
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe('invalid_payload');
  });

  it('400 si name contient < ou > (anti-XSS downstream)', async () => {
    const { POST } = await import('@/app/api/admin/users/create/route');
    const res = await POST(
      makeReq(
        { email: 'a@x.com', name: 'Hello <script>' },
        { 'x-admin-secret': 'admin-test-secret' }
      ) as never
    );
    expect(res.status).toBe(400);
    expect(upsertHubUserMock).not.toHaveBeenCalled();
  });

  it('400 si name contient un caractère contrôle (CRLF, etc.)', async () => {
    const { POST } = await import('@/app/api/admin/users/create/route');
    const res = await POST(
      makeReq(
        { email: 'a@x.com', name: 'Robert\r\nBcc: evil@x' },
        { 'x-admin-secret': 'admin-test-secret' }
      ) as never
    );
    expect(res.status).toBe(400);
  });

  it('idempotent : appel 2 retourne already_existed=true', async () => {
    upsertHubUserMock.mockResolvedValueOnce({
      userId: 'u1',
      supabaseUserId: 'uuid-1',
      email: 'a@x.com',
      created: false,
      alreadyExisted: true,
    });

    const { POST } = await import('@/app/api/admin/users/create/route');
    const res = await POST(
      makeReq({ email: 'a@x.com' }, { 'x-admin-secret': 'admin-test-secret' }) as never
    );
    const body = await res.json();
    expect(body.already_existed).toBe(true);
    expect(body.created).toBe(false);
  });

  it('race condition : upsertHubUser raceConditionResolved=true → 200 already_existed (jamais 500)', async () => {
    // Simule le path d'une race P2002 résolue dans upsertHubUser : la
    // route ne doit jamais voir l'erreur, juste retourner 200 +
    // already_existed=true. C'est le coeur du fix spec 13 S5.
    upsertHubUserMock.mockResolvedValueOnce({
      userId: 'u-raced',
      supabaseUserId: 'uuid-raced',
      email: 'race@x.com',
      created: false,
      alreadyExisted: true,
      raceConditionResolved: true,
    });

    const { POST } = await import('@/app/api/admin/users/create/route');
    const res = await POST(
      makeReq(
        { email: 'race@x.com' },
        { 'x-admin-secret': 'admin-test-secret' }
      ) as never
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      user_id: 'u-raced',
      supabase_user_id: 'uuid-raced',
      email: 'race@x.com',
      created: false,
      already_existed: true,
    });
    // Pas de fuite du flag interne dans la réponse publique
    expect(body).not.toHaveProperty('raceConditionResolved');
    expect(body).not.toHaveProperty('race_condition_resolved');
  });

  it('upsertHubUser throw (erreur DB non-race) → route propage l\'erreur', async () => {
    // Si upsertHubUser re-throw une vraie erreur DB (P1001 timeout,
    // pool exhausted, etc.), la route ne masque PAS — Next.js renvoie
    // 500. Pas de retry, pas de "200 silencieux". Vrai bug = vrai 500.
    upsertHubUserMock.mockRejectedValueOnce(
      Object.assign(new Error('connection refused'), { code: 'P1001' })
    );

    const { POST } = await import('@/app/api/admin/users/create/route');
    await expect(
      POST(
        makeReq(
          { email: 'a@x.com' },
          { 'x-admin-secret': 'admin-test-secret' }
        ) as never
      )
    ).rejects.toThrow(/connection refused/);
    // Pas d'audit log si la création a échoué : on n'a rien à logger
    expect(writeAuditLogMock).not.toHaveBeenCalled();
  });
});

// Restaure ADMIN_SECRET côté process pour ne pas polluer les autres test files
import { afterAll } from 'vitest';
afterAll(() => {
  if (ORIG_SECRET === undefined) delete process.env.ADMIN_SECRET;
  else process.env.ADMIN_SECRET = ORIG_SECRET;

  it('organisation: true crée l\'organisation Hub du compte (compte de test sans provision) ; sans l\'option, rien', async () => {
    upsertHubUserMock.mockResolvedValue({ userId: 'u9', supabaseUserId: 'uuid-9', email: 'e2e-x@veridian.site', created: true, alreadyExisted: false });
    writeAuditLogMock.mockResolvedValue(undefined);
    const { POST } = await import('@/app/api/admin/users/create/route');
    const avec = await (await POST(makeReq({ email: 'e2e-x@veridian.site', organisation: true }, { 'x-admin-secret': 'admin-test-secret' }) as never)).json();
    expect(avec.organisation).toEqual({ tenant_id: 't-org' });
    expect(assurerMock).toHaveBeenCalledWith(expect.anything(), 'e2e-x@veridian.site', 'uuid-9', null);
    assurerMock.mockClear();
    const sans = await (await POST(makeReq({ email: 'e2e-x@veridian.site' }, { 'x-admin-secret': 'admin-test-secret' }) as never)).json();
    expect(sans.organisation).toBeUndefined();
    expect(assurerMock).not.toHaveBeenCalled();
  });

  // VER-283 (12/12) : un espace jetable naît au Hub avec une adresse de TEST prouvée d'office, puis s'ouvre par `hub open`.
  it('adresse_de_test_prouvee : seule une adresse e2e-…@test.veridian.site est prouvée d\'office, jamais une autre', async () => {
    writeAuditLogMock.mockResolvedValue(undefined);
    const { POST } = await import('@/app/api/admin/users/create/route');
    updateManyMock.mockClear();
    for (const email of ['robert@veridian.site', 'e2e-x@veridian.site', 'e2e-x@test.veridian.site.evil.com', 'x-e2e-a@test.veridian.site']) {
      const r = await POST(makeReq({ email, adresse_de_test_prouvee: true }, { 'x-admin-secret': 'admin-test-secret' }) as never);
      expect(r.status, email).toBe(400);
    }
    expect(updateManyMock).not.toHaveBeenCalled();
    upsertHubUserMock.mockResolvedValue({ userId: 'u7', supabaseUserId: 'uuid-7', email: 'e2e-jetable-a1@test.veridian.site', created: true, alreadyExisted: false });
    const ok = await POST(makeReq({ email: 'e2e-jetable-a1@test.veridian.site', adresse_de_test_prouvee: true, organisation: true }, { 'x-admin-secret': 'admin-test-secret' }) as never);
    expect(ok.status).toBe(200);
    expect(updateManyMock).toHaveBeenCalledWith({ where: { id: 'u7', emailVerified: null }, data: { emailVerified: expect.any(Date) } });
    expect(writeAuditLogMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ payload: expect.objectContaining({ adresse_de_test_prouvee: true }) }));
    updateManyMock.mockClear();
    await POST(makeReq({ email: 'e2e-jetable-a1@test.veridian.site' }, { 'x-admin-secret': 'admin-test-secret' }) as never);
    expect(updateManyMock).not.toHaveBeenCalled();
  });
});
