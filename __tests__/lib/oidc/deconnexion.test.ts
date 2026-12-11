/**
 * Déconnexion OIDC (Hub → hub-oidc) : appel signé, jamais bloquant ni levé, issue rendue ; branchée sur `revokeAllSessions`, où son
 * échec se dit comme une app qui n'a pas suivi.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { pushMock } = vi.hoisted(() => ({ pushMock: vi.fn() }));
vi.mock('@/lib/identity/push-user', () => ({ pushUserToApps: pushMock }));

import { revokeAllSessions } from '@/lib/auth/session-revocation';
import { adresseInterne, deconnecterOidc } from '@/lib/oidc/deconnexion';
import { verifier } from '@/lib/oidc/signature';

const SECRET = 'secret-de-test-assez-long-pour-hkdf-0123456789';
const env = { AUTH_SECRET: SECRET, OIDC_INTERNE_URL: 'http://127.0.0.1:3300/' } as NodeJS.ProcessEnv;
const HUB = '11111111-1111-4111-8111-111111111111';

describe('deconnecterOidc', () => {
  it('adresse : OIDC_INTERNE_URL, sinon le port oidc de Nomad, sinon rien', () => {
    expect(adresseInterne(env)).toBe('http://127.0.0.1:3300');
    expect(adresseInterne({ NOMAD_PORT_oidc: '24567' } as NodeJS.ProcessEnv)).toBe('http://127.0.0.1:24567');
    expect(adresseInterne({ NOMAD_PORT_oidc: '1;rm' } as NodeJS.ProcessEnv)).toBeNull();
    expect(adresseInterne({} as NodeJS.ProcessEnv)).toBeNull();
  });

  it('POST signé vers /oidc-interne/deconnecter, corps {hub_user_id} : la signature reçue se vérifie', async () => {
    const f = vi.fn(async (_u: string, _i: RequestInit) => new Response('{"sessions":1}', { status: 200 }));
    expect(await deconnecterOidc(HUB, 'sessions_revoquees', { env, fetchImpl: f as never })).toBe('ok');
    const [url, init] = f.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:3300/oidc-interne/deconnecter');
    expect(init.method).toBe('POST');
    expect(init.body).toBe(JSON.stringify({ hub_user_id: HUB }));
    expect(verifier(new Headers(init.headers as Record<string, string>), init.body as string, Date.now(), env)).toBeNull();
  });

  it('refus, panne réseau, délai : `echec`, jamais une levée', async () => {
    expect(await deconnecterOidc(HUB, 'suspension', { env, fetchImpl: (async () => new Response('', { status: 401 })) as never })).toBe('echec');
    expect(await deconnecterOidc(HUB, 'suspension', { env, fetchImpl: (async () => { throw new TypeError('fetch failed'); }) as never })).toBe('echec');
  });

  it('sans tâche hub-oidc ou sans compte : `non_configure`, aucun appel', async () => {
    const f = vi.fn();
    expect(await deconnecterOidc(HUB, 'compte_supprime', { env: { AUTH_SECRET: SECRET } as NodeJS.ProcessEnv, fetchImpl: f as never })).toBe('non_configure');
    expect(await deconnecterOidc(null, 'compte_supprime', { env, fetchImpl: f as never })).toBe('non_configure');
    expect(f).not.toHaveBeenCalled();
  });

  it('sans AUTH_SECRET : `echec` (rien ne part non signé)', async () => {
    const f = vi.fn();
    expect(await deconnecterOidc(HUB, 'sessions_revoquees', { env: { OIDC_INTERNE_URL: 'http://127.0.0.1:3300' } as NodeJS.ProcessEnv, fetchImpl: f as never })).toBe('echec');
    expect(f).not.toHaveBeenCalled();
  });
});

describe('revokeAllSessions coupe aussi les sessions OIDC', () => {
  const prisma = { user: { update: vi.fn(async () => ({})) }, delegationGrant: { updateMany: vi.fn(async () => ({ count: 0 })) } } as never;
  beforeEach(() => {
    pushMock.mockReset().mockResolvedValue({ notifuse: 'ok' });
    vi.stubEnv('AUTH_SECRET', SECRET);
    vi.stubEnv('OIDC_INTERNE_URL', 'http://127.0.0.1:3300');
  });

  it('hub-oidc confirme : aucun échec, l’appel est parti pour ce compte', async () => {
    const f = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', f);
    expect((await revokeAllSessions(prisma, { id: 'u1', supabaseUserId: HUB })).appsEnEchec).toEqual([]);
    expect(f).toHaveBeenCalledWith('http://127.0.0.1:3300/oidc-interne/deconnecter', expect.objectContaining({ body: JSON.stringify({ hub_user_id: HUB }) }));
    vi.unstubAllGlobals();
  });

  it('hub-oidc ne confirme pas : « oidc » est dans les apps en échec', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 503 })));
    expect((await revokeAllSessions(prisma, { id: 'u1', supabaseUserId: HUB })).appsEnEchec).toEqual(['oidc']);
    vi.unstubAllGlobals();
  });
});
