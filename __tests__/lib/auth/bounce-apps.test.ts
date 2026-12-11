/**
 * Tests unitaires de `lib/auth/bounce-apps.ts` — appel HMAC depuis Hub vers
 * `POST <app>/api/sso/issue-magic-link` (cf. CONTRAT-HUB §6bis.8.3).
 *
 * Couvre :
 *  - résolution config (ENV present / absent)
 *  - succès : 200 + magic_link_url → renvoie l'URL
 *  - 200 sans magic_link_url → BounceError invalid_response
 *  - 200 avec host non-veridian.site → invalid_response (anti compromise app)
 *  - 400 user_not_in_app → BounceError(user_not_in_app)
 *  - 400 hub_user_conflict → BounceError(hub_user_conflict)
 *  - 400 autre → BounceError(unreachable)
 *  - 401/403 (HMAC mismatch) → unreachable
 *  - 404/405/501 (endpoint pas implémenté) → unreachable
 *  - 5xx → unreachable
 *  - timeout → unreachable
 *  - HMAC : timestamp + signature posés correctement
 *  - support de l'env custom + fetchImpl mocké
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createHmac } from 'crypto';
import {
  issueMagicLinkForApp,
  resolveAppConfig,
  listSupportedApps,
  BounceError,
} from '@/lib/auth/bounce-apps';
import { exigeV1, exigeV2 } from '../hmac/aide-v2';

const TEST_SECRET = 'hub-api-secret-test-32-bytes-xxxxxxx';
const TEST_URL = 'https://notifuse.veridian.site';

function makeEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    NOTIFUSE_API_URL: TEST_URL,
    NOTIFUSE_HUB_API_SECRET: TEST_SECRET,
    ...extra,
  };
}

describe('resolveAppConfig', () => {
  it('notifuse : URL + secret présents → config', () => {
    const c = resolveAppConfig('notifuse', makeEnv());
    expect(c).not.toBeNull();
    expect(c!.appName).toBe('notifuse');
    expect(c!.apiUrl).toBe(TEST_URL);
    expect(c!.hubSecret).toBe(TEST_SECRET);
  });

  it('trim trailing slash sur apiUrl', () => {
    const c = resolveAppConfig('notifuse', { ...makeEnv(), NOTIFUSE_API_URL: 'https://notifuse.veridian.site/' });
    expect(c!.apiUrl).toBe('https://notifuse.veridian.site');
  });

  it('URL absente → null', () => {
    const c = resolveAppConfig('notifuse', { NOTIFUSE_HUB_API_SECRET: TEST_SECRET });
    expect(c).toBeNull();
  });

  it('secret absent → null', () => {
    const c = resolveAppConfig('notifuse', { NOTIFUSE_API_URL: TEST_URL });
    expect(c).toBeNull();
  });

  it('app inconnue → null', () => {
    expect(resolveAppConfig('evil-app', makeEnv())).toBeNull();
    expect(resolveAppConfig('', makeEnv())).toBeNull();
  });

  it('prospection est mappé', () => {
    const c = resolveAppConfig('prospection', {
      PROSPECTION_API_URL: 'https://prospection.veridian.site',
      PROSPECTION_HUB_API_SECRET: 'sec',
    });
    expect(c).not.toBeNull();
    expect(c!.apiUrl).toBe('https://prospection.veridian.site');
  });

  it('prospection : fallback legacy PROSPECTION_TENANT_API_SECRET', () => {
    // En prod seul le secret legacy est posé (cf readProspectionSecret).
    // Sans fallback, le bounce OAuth échouait en `not_configured`.
    const c = resolveAppConfig('prospection', {
      PROSPECTION_API_URL: 'https://prospection.veridian.site',
      PROSPECTION_TENANT_API_SECRET: 'legacy-sec',
    });
    expect(c).not.toBeNull();
    expect(c!.hubSecret).toBe('legacy-sec');
  });

  it('prospection : le secret canonique prime sur le legacy', () => {
    const c = resolveAppConfig('prospection', {
      PROSPECTION_API_URL: 'https://prospection.veridian.site',
      PROSPECTION_HUB_API_SECRET: 'canon',
      PROSPECTION_TENANT_API_SECRET: 'legacy',
    });
    expect(c!.hubSecret).toBe('canon');
  });

  it('cms est mappé', () => {
    const c = resolveAppConfig('cms', {
      CMS_API_URL: 'https://cms.veridian.site',
      CMS_HUB_API_SECRET: 'sec',
    });
    expect(c).not.toBeNull();
  });

  it('analytics est mappé', () => {
    const c = resolveAppConfig('analytics', {
      ANALYTICS_API_URL: 'https://analytics.veridian.site',
      ANALYTICS_HUB_API_SECRET: 'sec',
    });
    expect(c).not.toBeNull();
  });
});

describe('listSupportedApps', () => {
  it('renvoie la liste des apps officielles', () => {
    const apps = listSupportedApps();
    expect(apps).toContain('notifuse');
    expect(apps).toContain('prospection');
    expect(apps).toContain('cms');
    expect(apps).toContain('analytics');
    expect(apps).toContain('crm');
    expect(apps).toContain('analytics-rybbit');
    expect(apps).toContain('academy');
    expect(apps).toContain('builder');
    expect(apps).toHaveLength(8);
  });
});

describe('issueMagicLinkForApp — succès', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('200 + magic_link_url valide → renvoie URL', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({ magic_link_url: 'https://notifuse.app.veridian.site/auth/token?t=abc' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const r = await issueMagicLinkForApp(
      { app: 'notifuse', hubUserId: 'uuid-1', email: 'a@b.c' },
      { env: makeEnv(), fetchImpl: fetchMock as never },
    );
    expect(r.magicLinkUrl).toBe('https://notifuse.app.veridian.site/auth/token?t=abc');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${TEST_URL}/api/sso/issue-magic-link`);
    expect((init as RequestInit).method).toBe('POST');
  });

  it('un emprunt part dans le corps signé, et l\'app dit si elle l\'a journalisé ; sans emprunt, rien (VER-263)', async () => {
    const emprunt = { id: 'e-1', par: 'h-admin', expire_le: '2026-11-25T23:00:00.000Z' };
    const appel = async (rendu: object, e?: typeof emprunt | null) => {
      const f = vi.fn(async (_u: string, _i: RequestInit) => new Response(JSON.stringify({ magic_link_url: 'https://notifuse.veridian.site/t', ...rendu }), { status: 200 }));
      const r = await issueMagicLinkForApp({ app: 'notifuse', hubUserId: 'u', email: 'a@b.c', emprunt: e }, { env: makeEnv(), fetchImpl: f as never });
      return { trace: r.empruntJournalise, corps: JSON.parse(f.mock.calls[0][1].body as string) };
    };
    expect(await appel({ emprunt_journalise: true }, emprunt)).toMatchObject({ trace: true, corps: { emprunt } });
    expect((await appel({ emprunt_journalise: 'oui' }, emprunt)).trace).toBe(false);
    expect((await appel({}, null)).corps).toEqual({ hub_user_id: 'u', email: 'a@b.c' });
  });

  it('pose les headers HMAC corrects (timestamp + signature)', async () => {
    const FIXED_NOW = 1_700_000_000_000;
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({ magic_link_url: 'https://notifuse.veridian.site/auth/token?t=z' }),
        { status: 200 },
      ),
    );
    await issueMagicLinkForApp(
      { app: 'notifuse', hubUserId: 'uuid-1', email: 'a@b.c' },
      {
        env: makeEnv(),
        fetchImpl: fetchMock as never,
        nowMs: () => FIXED_NOW,
      },
    );
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(headers['X-Veridian-Timestamp']).toBe(String(FIXED_NOW));
    expect(headers['Content-Type']).toBe('application/json');

    const body = init.body as string;
    expect(JSON.parse(body)).toEqual({ hub_user_id: 'uuid-1', email: 'a@b.c' });

    // Recompute la signature attendue
    const expectedSig = createHmac('sha256', TEST_SECRET)
      .update(`${FIXED_NOW}.${body}`)
      .digest('hex');
    expect(headers['X-Veridian-Hub-Signature']).toBe(expectedSig);
  });
});

describe('issueMagicLinkForApp — erreurs business', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('ENV non configurée → BounceError(not_configured)', async () => {
    await expect(
      issueMagicLinkForApp(
        { app: 'notifuse', hubUserId: 'u', email: 'a@b.c' },
        { env: {}, fetchImpl: vi.fn() as never },
      ),
    ).rejects.toMatchObject({ code: 'not_configured' });
  });

  it('400 user_not_in_app → BounceError(user_not_in_app)', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ error: 'user_not_in_app' }), { status: 400 }),
    );
    await expect(
      issueMagicLinkForApp(
        { app: 'notifuse', hubUserId: 'u', email: 'a@b.c' },
        { env: makeEnv(), fetchImpl: fetchMock as never },
      ),
    ).rejects.toMatchObject({ code: 'user_not_in_app', httpStatus: 400 });
  });

  it('400 hub_user_conflict → BounceError(hub_user_conflict), pas un incident réseau', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ error: 'hub_user_conflict' }), { status: 400 }),
    );
    await expect(
      issueMagicLinkForApp(
        { app: 'notifuse', hubUserId: 'u', email: 'a@b.c' },
        { env: makeEnv(), fetchImpl: fetchMock as never },
      ),
    ).rejects.toMatchObject({ code: 'hub_user_conflict', httpStatus: 400 });
  });

  it('423 → workspace_suspended : ni une panne, ni un compte à créer', async () => {
    const fetchMock = vi.fn(async () => Response.json({ error: 'workspace_suspended' }, { status: 423 }));
    await expect(issueMagicLinkForApp({ app: 'crm', hubUserId: 'u', email: 'a@b.c' }, { env: { ...makeEnv(), CRM_API_URL: 'https://crm.app.veridian.site', CRM_HUB_API_SECRET: 's' }, fetchImpl: fetchMock as never })).rejects.toMatchObject({ code: 'workspace_suspended', httpStatus: 423 });
  });

  it('400 autre erreur → BounceError(unreachable)', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ error: 'bad_input' }), { status: 400 }),
    );
    await expect(
      issueMagicLinkForApp(
        { app: 'notifuse', hubUserId: 'u', email: 'a@b.c' },
        { env: makeEnv(), fetchImpl: fetchMock as never },
      ),
    ).rejects.toMatchObject({ code: 'unreachable', httpStatus: 400 });
  });

  it('401 (HMAC mismatch) → unreachable', async () => {
    const fetchMock = vi.fn(async () => new Response('unauthorized', { status: 401 }));
    await expect(
      issueMagicLinkForApp(
        { app: 'notifuse', hubUserId: 'u', email: 'a@b.c' },
        { env: makeEnv(), fetchImpl: fetchMock as never },
      ),
    ).rejects.toMatchObject({ code: 'unreachable', httpStatus: 401 });
  });

  it('403 (forbidden) → unreachable', async () => {
    const fetchMock = vi.fn(async () => new Response('forbidden', { status: 403 }));
    await expect(
      issueMagicLinkForApp(
        { app: 'notifuse', hubUserId: 'u', email: 'a@b.c' },
        { env: makeEnv(), fetchImpl: fetchMock as never },
      ),
    ).rejects.toMatchObject({ code: 'unreachable', httpStatus: 403 });
  });

  it('404 (endpoint pas implémenté côté app) → unreachable', async () => {
    const fetchMock = vi.fn(async () => new Response('not found', { status: 404 }));
    await expect(
      issueMagicLinkForApp(
        { app: 'notifuse', hubUserId: 'u', email: 'a@b.c' },
        { env: makeEnv(), fetchImpl: fetchMock as never },
      ),
    ).rejects.toMatchObject({ code: 'unreachable', httpStatus: 404 });
  });

  it('501 (not implemented) → unreachable', async () => {
    const fetchMock = vi.fn(async () => new Response('', { status: 501 }));
    await expect(
      issueMagicLinkForApp(
        { app: 'notifuse', hubUserId: 'u', email: 'a@b.c' },
        { env: makeEnv(), fetchImpl: fetchMock as never },
      ),
    ).rejects.toMatchObject({ code: 'unreachable', httpStatus: 501 });
  });

  it('500 → unreachable', async () => {
    const fetchMock = vi.fn(async () => new Response('boom', { status: 500 }));
    await expect(
      issueMagicLinkForApp(
        { app: 'notifuse', hubUserId: 'u', email: 'a@b.c' },
        { env: makeEnv(), fetchImpl: fetchMock as never },
      ),
    ).rejects.toMatchObject({ code: 'unreachable', httpStatus: 500 });
  });

  it('502/503/504 → unreachable', async () => {
    for (const status of [502, 503, 504]) {
      const fetchMock = vi.fn(async () => new Response('', { status }));
      await expect(
        issueMagicLinkForApp(
          { app: 'notifuse', hubUserId: 'u', email: 'a@b.c' },
          { env: makeEnv(), fetchImpl: fetchMock as never },
        ),
      ).rejects.toMatchObject({ code: 'unreachable', httpStatus: status });
    }
  });

  it('network throw → unreachable', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    });
    await expect(
      issueMagicLinkForApp(
        { app: 'notifuse', hubUserId: 'u', email: 'a@b.c' },
        { env: makeEnv(), fetchImpl: fetchMock as never },
      ),
    ).rejects.toMatchObject({ code: 'unreachable' });
  });

  it('200 sans magic_link_url → invalid_response', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await expect(
      issueMagicLinkForApp(
        { app: 'notifuse', hubUserId: 'u', email: 'a@b.c' },
        { env: makeEnv(), fetchImpl: fetchMock as never },
      ),
    ).rejects.toMatchObject({ code: 'invalid_response' });
  });

  it('200 magic_link_url avec host evil.com → invalid_response (anti-compromise app)', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ magic_link_url: 'https://evil.com/x' }), { status: 200 }),
    );
    await expect(
      issueMagicLinkForApp(
        { app: 'notifuse', hubUserId: 'u', email: 'a@b.c' },
        { env: makeEnv(), fetchImpl: fetchMock as never },
      ),
    ).rejects.toMatchObject({ code: 'invalid_response' });
  });

  it('200 magic_link_url avec faux suffixe veridian.site.attacker.com → invalid_response', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({ magic_link_url: 'https://notifuse.veridian.site.attacker.com/x' }),
        { status: 200 },
      ),
    );
    await expect(
      issueMagicLinkForApp(
        { app: 'notifuse', hubUserId: 'u', email: 'a@b.c' },
        { env: makeEnv(), fetchImpl: fetchMock as never },
      ),
    ).rejects.toMatchObject({ code: 'invalid_response' });
  });

  it('200 magic_link_url http (pas TLS) → invalid_response', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ magic_link_url: 'http://notifuse.veridian.site/x' }), { status: 200 }),
    );
    await expect(
      issueMagicLinkForApp(
        { app: 'notifuse', hubUserId: 'u', email: 'a@b.c' },
        { env: makeEnv(), fetchImpl: fetchMock as never },
      ),
    ).rejects.toMatchObject({ code: 'invalid_response' });
  });
});

describe('BounceError', () => {
  it('porte code + httpStatus', () => {
    const e = new BounceError('user_not_in_app', 'no workspace', 400);
    expect(e.code).toBe('user_not_in_app');
    expect(e.httpStatus).toBe(400);
    expect(e.message).toBe('no workspace');
    expect(e.name).toBe('BounceError');
    expect(e).toBeInstanceOf(Error);
  });
});

describe('organisations au rebond (§5.22)', () => {
  const envoyer = async (organisations?: { hub_tenant_id: string; role: string; version: number }[]) => {
    let corps = '';
    let signature = '';
    await issueMagicLinkForApp({ app: 'crm', hubUserId: 'u', email: 'a@b.fr', organisations }, {
      env: { NODE_ENV: 'test', CRM_API_URL: 'https://crm.test', CRM_HUB_API_SECRET: 's' } as NodeJS.ProcessEnv,
      nowMs: () => 1,
      fetchImpl: (async (_u: string, i: RequestInit) => { corps = String(i.body); signature = (i.headers as Record<string, string>)['X-Veridian-Hub-Signature']; return Response.json({ magic_link_url: 'https://crm.app.veridian.site/x' }); }) as unknown as typeof fetch,
    });
    const { createHmac } = await import('node:crypto');
    expect(signature).toBe(createHmac('sha256', 's').update(`1.${corps}`).digest('hex'));
    return JSON.parse(corps);
  };
  it('dans le corps signé ; absent quand il n\'y en a pas', async () => {
    const o = [{ hub_tenant_id: 't', role: 'admin', version: 2 }];
    expect((await envoyer(o)).organisations).toEqual(o);
    expect(await envoyer([])).not.toHaveProperty('organisations');
    expect(await envoyer()).not.toHaveProperty('organisations');
  });
  it('organisation active : `hub_tenant_id` dans le corps signé ; sans choix, le champ n\'existe pas', async () => {
    const corpsDe = async (hubTenantId?: string | null) => {
      let corps = '';
      await issueMagicLinkForApp({ app: 'crm', hubUserId: 'u', email: 'a@b.fr', hubTenantId }, { env: { NODE_ENV: 'test', CRM_API_URL: 'https://crm.test', CRM_HUB_API_SECRET: 's' } as NodeJS.ProcessEnv, fetchImpl: (async (_u: string, i: RequestInit) => { corps = String(i.body); return Response.json({ magic_link_url: 'https://crm.app.veridian.site/x' }); }) as unknown as typeof fetch });
      return JSON.parse(corps);
    };
    expect((await corpsDe('T-1')).hub_tenant_id).toBe('T-1');
    expect(await corpsDe(null)).not.toHaveProperty('hub_tenant_id');
    expect(await corpsDe()).not.toHaveProperty('hub_tenant_id');
  });
});

describe('issueMagicLinkForApp, version de signature', () => {
  const emettre = async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ magic_link_url: 'https://notifuse.veridian.site/auth/token?t=z' }), { status: 200 }));
    await issueMagicLinkForApp({ app: 'notifuse', hubUserId: 'uuid-1', email: 'a@b.c' }, { env: makeEnv(), fetchImpl: fetchMock as never, nowMs: () => 1_700_000_000_000 });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    return { url, corps: String(init.body), h: init.headers as Record<string, string> };
  };
  afterEach(() => vi.unstubAllEnvs());
  it('HMAC_V2_APPS=notifuse : le rebond part en v2, lié à son chemin', async () => {
    vi.stubEnv('HMAC_V2_APPS', 'notifuse');
    const v = await emettre();
    exigeV2(v.h, TEST_SECRET, 'POST', v.url, v.corps);
    expect(v.h['X-Veridian-Timestamp']).toBe('1700000000000');
  });
  it('variable absente : v1', async () => {
    const v = await emettre();
    exigeV1(v.h, TEST_SECRET, v.corps);
  });
});
