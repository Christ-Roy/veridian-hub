// @vitest-environment node
// Un administrateur ne désactive pas sa MFA (3.3.1) ; un emprunt ne touche pas la MFA du client (2.4.1).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ auth: vi.fn(), admin: vi.fn(), maj: vi.fn(), compte: vi.fn() }));

vi.mock('@/auth', () => ({ auth: m.auth }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: { update: m.maj },
    account: { findFirst: m.compte },
  },
}));
vi.mock('@/lib/admin/check-admin', () => ({ administrateurDe: m.admin }));
vi.mock('@/lib/auth/recent-auth', () => ({
  PREUVE_COMPTE_S: 86400,
  denyUnlessRecentAuth: vi.fn(async () => null),
  denyIfImpersonated: vi.fn(async () => {
    const s = await m.auth();
    return s?.user?.impersonated === true
      ? new Response(JSON.stringify({ error: 'impersonation_interdite' }), { status: 403 })
      : null;
  }),
}));

import { POST } from '@/app/api/auth/mfa/toggle/route';

const req = (enabled: boolean) =>
  new Request('https://hub.test/api/auth/mfa/toggle', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  m.auth.mockResolvedValue({ user: { id: 'u1', email: 'r@v', authAt: Math.floor(Date.now() / 1000) } });
  m.compte.mockResolvedValue({ id: 'c1' });
  m.maj.mockResolvedValue({});
  m.admin.mockResolvedValue(null);
});

describe('POST /api/auth/mfa/toggle', () => {
  it('un administrateur ne désactive pas sa MFA : 403, rien n\'est écrit', async () => {
    m.admin.mockResolvedValue({ userId: 'u1', hubUserId: 'h', email: 'r@v' });
    const r = await POST(req(false));
    expect(r.status).toBe(403);
    expect(await r.json()).toMatchObject({ error: 'mfa_obligatoire' });
    expect(m.maj).not.toHaveBeenCalled();
  });

  it('un administrateur peut activer sa MFA', async () => {
    m.admin.mockResolvedValue({ userId: 'u1', hubUserId: 'h', email: 'r@v' });
    const r = await POST(req(true));
    expect(r.status).toBe(200);
    expect(m.maj).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { mfaEnabled: true } });
  });

  it('un compte ordinaire peut désactiver sa MFA, comme avant', async () => {
    const r = await POST(req(false));
    expect(r.status).toBe(200);
    expect(m.maj).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { mfaEnabled: false } });
  });

  it('une session d\'emprunt ne touche pas la MFA du client : 403', async () => {
    m.auth.mockResolvedValue({ user: { id: 'u1', email: 'r@v', impersonated: true, authAt: Math.floor(Date.now() / 1000) } });
    const r = await POST(req(false));
    expect(r.status).toBe(403);
    expect(m.maj).not.toHaveBeenCalled();
  });
});
