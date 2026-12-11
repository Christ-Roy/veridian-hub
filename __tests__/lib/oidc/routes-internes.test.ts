/**
 * Routes internes lues par hub-oidc : la signature passe AVANT toute lecture (401 identique, rien du compte), le verdict ensuite.
 * Une panne n'est jamais un verdict (503 : hub-oidc refuse).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ auth: vi.fn(), session: vi.fn(), compte: vi.fn() }));
vi.mock('@/auth', () => ({ auth: m.auth }));
vi.mock('@/lib/prisma', () => ({ prisma: { marque: 'prisma' } }));
vi.mock('@/lib/oidc/verdict', () => ({ verdictDeSession: m.session, verdictDeCompte: m.compte }));

import { POST as compte } from '@/app/api/oidc/interne/compte/route';
import { POST as sessionRoute } from '@/app/api/oidc/interne/session/route';
import { signer } from '@/lib/oidc/signature';

const SECRET = 'secret-de-test-assez-long-pour-hkdf-0123456789';
const requete = (corps: string, entetes: Record<string, string>) => new Request('http://127.0.0.1:3000/api/oidc/interne/x', { method: 'POST', headers: { 'content-type': 'application/json', cookie: '__Secure-authjs.session-token=abc', ...entetes }, body: corps });

beforeEach(() => {
  vi.stubEnv('AUTH_SECRET', SECRET);
  m.auth.mockReset().mockResolvedValue({ user: { id: 'cuid-1', authAt: 1 } });
  m.session.mockReset().mockResolvedValue({ connecte: false });
  m.compte.mockReset().mockResolvedValue({ connecte: false });
});

describe('POST /api/oidc/interne/session', () => {
  const corps = '{"client_id":"analytics-abc"}';

  it('signée : verdict de la session lue par auth(), sans cache', async () => {
    m.session.mockResolvedValue({ connecte: true, hub_user_id: 'h' });
    const r = await sessionRoute(requete(corps, signer(corps)));
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(await r.json()).toEqual({ connecte: true, hub_user_id: 'h' });
    expect(m.auth).toHaveBeenCalledTimes(1);
    expect(m.session).toHaveBeenCalledWith({ marque: 'prisma' }, { user: { id: 'cuid-1', authAt: 1 } });
  });

  it('sans signature, fausse, expirée, ou corps altéré : 401 identique, ni session lue ni compte', async () => {
    const vieille = signer(corps, Date.now() - 120_000);
    const autre = signer(corps, Date.now(), { AUTH_SECRET: 'autre-secret-0123456789-0123456789-xx' } as NodeJS.ProcessEnv);
    for (const req of [requete(corps, {}), requete(corps, autre), requete(corps, vieille), requete('{"client_id":"analytics-abd"}', signer(corps))]) {
      const r = await sessionRoute(req);
      expect(r.status).toBe(401);
      expect(await r.json()).toEqual({ error: 'unauthorized' });
    }
    expect(m.auth).not.toHaveBeenCalled();
    expect(m.session).not.toHaveBeenCalled();
  });

  it('signée mais corps hors contrat : 400', async () => {
    const c = '{"client_id":"x","extra":1}';
    expect((await sessionRoute(requete(c, signer(c)))).status).toBe(400);
  });

  it('base en panne : 503, jamais un verdict', async () => {
    m.session.mockRejectedValue(new Error('base'));
    const r = await sessionRoute(requete(corps, signer(corps)));
    expect(r.status).toBe(503);
  });
});

describe('POST /api/oidc/interne/compte', () => {
  const corps = '{"hub_user_id":"11111111-1111-4111-8111-111111111111"}';

  it('signée : verdict du compte, sans session', async () => {
    m.compte.mockResolvedValue({ connecte: true });
    const r = await compte(requete(corps, signer(corps)));
    expect(r.status).toBe(200);
    expect(m.compte).toHaveBeenCalledWith({ marque: 'prisma' }, '11111111-1111-4111-8111-111111111111');
    expect(m.auth).not.toHaveBeenCalled();
  });

  it('non signée : 401, aucune lecture du compte', async () => {
    const r = await compte(requete(corps, {}));
    expect(r.status).toBe(401);
    expect(m.compte).not.toHaveBeenCalled();
  });
});
