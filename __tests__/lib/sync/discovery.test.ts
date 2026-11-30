/**
 * Tests unitaires de `lib/sync/discovery.ts` (Niveau 1 du tenant sync).
 *
 * Couvre :
 *   - Cas heureux : 200 + workspaces → snapshots typed
 *   - 404 → { found: false }
 *   - 5xx / timeout → { error } sans throw
 *   - App non configurée (ENV manquant) → { error: 'app_not_configured' }
 *   - Discovery cross-app : Promise.allSettled, partial failures
 *   - HMAC headers présents (timestamp + signature)
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createHmac } from 'node:crypto';

import {
  discoverAppForEmail,
  discoverUserApps,
  readAppSecrets,
} from '@/lib/sync/discovery';
import { exigeV1, exigeV2 } from '../hmac/aide-v2';

const ORIGINAL_ENV = { ...process.env };

beforeEach(() => {
  vi.useRealTimers();
  // Reset toutes les ENV sync à des valeurs connues pour les tests.
  process.env.NOTIFUSE_API_URL = 'https://notifuse.test';
  process.env.NOTIFUSE_HUB_API_SECRET = 'notifuse-secret-test';
  process.env.PROSPECTION_API_URL = 'https://prospection.test';
  process.env.PROSPECTION_HUB_API_SECRET = 'prospection-secret-test';
  delete process.env.ANALYTICS_API_URL;
  delete process.env.ANALYTICS_HUB_API_SECRET;
  delete process.env.CMS_API_URL;
  delete process.env.CMS_HUB_API_SECRET;
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

function jsonResp(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('discoverAppForEmail', () => {
  it('parses workspaces into typed snapshots on 200', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResp(200, {
        found: true,
        workspaces: [
          {
            workspace_id: 'ws-1',
            workspace_name: 'AVSE',
            role: 'owner',
            plan: 'pro',
            status: 'active',
            magic_link_capable: true,
            fallback_url: 'https://notifuse.test/console',
          },
        ],
      }),
    );

    const result = await discoverAppForEmail('notifuse', 'user@x.com', {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result).toEqual({
      found: true,
      snapshots: [
        expect.objectContaining({
          app: 'notifuse',
          workspaceId: 'ws-1',
          workspaceName: 'AVSE',
          role: 'owner',
          plan: 'pro',
          status: 'active',
          magicLinkCapable: true,
          fallbackUrl: 'https://notifuse.test/console',
        }),
      ],
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns { found: false } on 404', async () => {
    const fetchMock = vi.fn(async () => jsonResp(404, { found: false }));
    const result = await discoverAppForEmail('notifuse', 'unknown@x.com', {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(result).toEqual({ found: false });
  });

  it('returns { found: false } if body.found=false even with 200', async () => {
    const fetchMock = vi.fn(async () => jsonResp(200, { found: false }));
    const result = await discoverAppForEmail('notifuse', 'unknown@x.com', {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(result).toEqual({ found: false });
  });

  it('returns { error, httpStatus } on 5xx', async () => {
    const fetchMock = vi.fn(async () => jsonResp(503, { error: 'down' }));
    const result = await discoverAppForEmail('notifuse', 'user@x.com', {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(result).toMatchObject({ error: 'http_503', httpStatus: 503 });
  });

  it('returns { error: app_not_configured } when ENV missing', async () => {
    const result = await discoverAppForEmail('analytics', 'user@x.com');
    expect(result).toMatchObject({
      error: expect.stringContaining('app_not_configured'),
    });
  });

  it('returns { error: timeout_XXXms } when fetch is aborted', async () => {
    const fetchMock = vi.fn(
      (_url: string, init: RequestInit | undefined): Promise<Response> => {
        // Simule un timeout : on attend que le signal soit aborted.
        return new Promise((_, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
      },
    );
    const result = await discoverAppForEmail('notifuse', 'user@x.com', {
      fetchImpl: fetchMock as unknown as typeof fetch,
      timeoutMs: 20,
    });
    expect(result).toMatchObject({ error: expect.stringContaining('timeout_') });
  });

  it('attaches HMAC headers (timestamp + signature) on request', async () => {
    let capturedHeaders: Headers | undefined;
    const fetchMock = vi.fn(
      async (_url: string, init: RequestInit | undefined): Promise<Response> => {
        capturedHeaders = new Headers(init?.headers);
        return jsonResp(404, { found: false });
      },
    );

    await discoverAppForEmail('notifuse', 'user@x.com', {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(capturedHeaders?.get('X-Veridian-Timestamp')).toMatch(/^\d+$/);
    const sig = capturedHeaders?.get('X-Veridian-Hub-Signature');
    expect(sig).toMatch(/^[0-9a-f]{64}$/);

    // Vérif HMAC : on recalcule avec le secret connu en test.
    const ts = capturedHeaders?.get('X-Veridian-Timestamp');
    const expected = createHmac('sha256', 'notifuse-secret-test')
      .update(`${ts}.`)
      .digest('hex');
    expect(sig).toBe(expected);
  });

  it('encodes email in querystring (special chars)', async () => {
    let capturedUrl = '';
    const fetchMock = vi.fn(async (url: string): Promise<Response> => {
      capturedUrl = url;
      return jsonResp(404, { found: false });
    });
    await discoverAppForEmail('notifuse', 'user+test@x.com', {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(capturedUrl).toContain('email=user%2Btest%40x.com');
  });

  it('falls back on legacy secret for prospection', async () => {
    delete process.env.PROSPECTION_HUB_API_SECRET;
    process.env.PROSPECTION_TENANT_API_SECRET = 'legacy-prospection';
    let capturedHeaders: Headers | undefined;
    const fetchMock = vi.fn(
      async (_url: string, init: RequestInit | undefined): Promise<Response> => {
        capturedHeaders = new Headers(init?.headers);
        return jsonResp(404, { found: false });
      },
    );
    await discoverAppForEmail('prospection', 'user@x.com', {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const ts = capturedHeaders?.get('X-Veridian-Timestamp');
    const expected = createHmac('sha256', 'legacy-prospection')
      .update(`${ts}.`)
      .digest('hex');
    expect(capturedHeaders?.get('X-Veridian-Hub-Signature')).toBe(expected);
  });
});

describe('discoverUserApps (cross-app aggregator)', () => {
  it('returns result for all 6 apps, with not-configured apps as error', async () => {
    const fetchMock = vi.fn(async () => jsonResp(404, { found: false }));
    const result = await discoverUserApps('user@x.com', {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(Object.keys(result.apps).sort()).toEqual([
      'academy',
      'analytics',
      'builder',
      'crm',
      'notifuse',
      'prospection',
    ]);
    expect(result.apps.notifuse).toEqual({ found: false });
    expect(result.apps.prospection).toEqual({ found: false });
    expect(result.apps.analytics).toMatchObject({
      error: expect.stringContaining('app_not_configured'),
    });
    expect(result.email).toBe('user@x.com');
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('isolates failures — one app throws does not break the others', async () => {
    const fetchMock = vi.fn(async (url: string): Promise<Response> => {
      if (url.includes('notifuse.test')) {
        throw new Error('boom notifuse');
      }
      return jsonResp(200, {
        found: true,
        workspaces: [{ workspace_id: 'ws-prosp', plan: 'pro' }],
      });
    });

    const result = await discoverUserApps('user@x.com', {
      fetchImpl: fetchMock as unknown as typeof fetch,
      apps: ['notifuse', 'prospection'],
    });
    expect(result.apps.notifuse).toMatchObject({ error: 'boom notifuse' });
    expect(result.apps.prospection).toMatchObject({
      found: true,
      snapshots: expect.arrayContaining([
        expect.objectContaining({ app: 'prospection', workspaceId: 'ws-prosp' }),
      ]),
    });
  });
});

describe('configuredSyncApps', () => {
  it('ne compte que les apps câblées : pas de fausse dérive pour Twenty en prod', async () => {
    const { configuredSyncApps } = await import('@/lib/sync/discovery');
    vi.stubEnv('CRM_API_URL', '');
    vi.stubEnv('CRM_HUB_API_SECRET', '');
    expect(configuredSyncApps()).not.toContain('crm');
    vi.stubEnv('CRM_API_URL', 'https://crm.test');
    expect(configuredSyncApps()).not.toContain('crm');
    vi.stubEnv('CRM_HUB_API_SECRET', 'secret');
    expect(configuredSyncApps()).toContain('crm');
    vi.unstubAllEnvs();
  });
});

describe('discoverAppForEmail — jointure hub_user_id', () => {
  it('les apps qui lisent hub_user_id le reçoivent (il prime sur l\'adresse) ; Prospection, qui ne le lit pas, non', async () => {
    vi.stubEnv('PROSPECTION_API_URL', 'https://prospection.test');
    vi.stubEnv('PROSPECTION_HUB_API_SECRET', 'cle');
    vi.stubEnv('ANALYTICS_API_URL', 'https://analytics.test');
    vi.stubEnv('ANALYTICS_HUB_API_SECRET', 'cle');
    const fetchImpl = vi.fn(async () => jsonResp(404, { found: false }));
    await discoverAppForEmail('analytics', 'a@b.c', { fetchImpl: fetchImpl as never, hubUserId: 'hub-1' });
    await discoverAppForEmail('notifuse', 'a@b.c', { fetchImpl: fetchImpl as never, hubUserId: 'hub-1' });
    await discoverAppForEmail('prospection', 'a@b.c', { fetchImpl: fetchImpl as never, hubUserId: 'hub-1' });
    const urls = fetchImpl.mock.calls.map((c) => String((c as unknown as [string])[0]));
    expect(urls[0]).toBe('https://analytics.test/api/users/by-email?email=a%40b.c&hub_user_id=hub-1');
    expect(urls[1]).toBe('https://notifuse.test/api/users/by-email?email=a%40b.c&hub_user_id=hub-1');
    expect(urls[2]).toBe('https://prospection.test/api/users/by-email?email=a%40b.c');
    vi.unstubAllEnvs();
  });
});

describe('rôle porté par le Hub (§5.22)', () => {
  it('hub_role et native_admin : lus quand l\'app les rend, jamais devinés', async () => {
    vi.stubEnv('CRM_API_URL', 'https://crm.test');
    vi.stubEnv('CRM_HUB_API_SECRET', 's');
    const lire = async (w: object) => {
      const r = await discoverAppForEmail('crm', 'a@b.fr', { fetchImpl: (async () => Response.json({ found: true, workspaces: [{ workspace_id: 'w', ...w }] })) as unknown as typeof fetch });
      return 'found' in r && r.found ? [r.snapshots[0].hubRole, r.snapshots[0].nativeAdmin] : null;
    };
    expect(await lire({ hub_role: 'admin', native_admin: true })).toEqual(['admin', true]);
    expect(await lire({ hub_role: null, native_admin: false })).toEqual([null, false]);
    expect(await lire({})).toEqual([undefined, undefined]);
    expect(await lire({ native_admin: 'oui' })).toEqual([undefined, undefined]);
    vi.unstubAllEnvs();
  });
});

describe('readAppSecrets', () => {
  it('le courant puis l\'ancien nom, sans doublon ; un vide ne compte jamais', () => {
    vi.stubEnv('PROSPECTION_HUB_API_SECRET', 'neuf');
    vi.stubEnv('PROSPECTION_TENANT_API_SECRET', 'ancien');
    expect(readAppSecrets('prospection')).toEqual(['neuf', 'ancien']);
    vi.stubEnv('PROSPECTION_TENANT_API_SECRET', 'neuf');
    expect(readAppSecrets('prospection')).toEqual(['neuf']);
    for (const vide of ['', '  ']) { vi.stubEnv('PROSPECTION_TENANT_API_SECRET', vide); expect(readAppSecrets('prospection')).toEqual(['neuf']); }
    vi.stubEnv('PROSPECTION_HUB_API_SECRET', '');
    expect(readAppSecrets('prospection')).toEqual([]);
    vi.unstubAllEnvs();
  });
});

describe('discoverAppForEmail, version de signature', () => {
  const decouvrir = async () => {
    const fetchMock = vi.fn(async () => jsonResp(200, { found: false }));
    await discoverAppForEmail('notifuse', 'user@x.com', { fetchImpl: fetchMock as unknown as typeof fetch, hubUserId: 'h1' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    return { url, h: init.headers as Record<string, string> };
  };
  it('HMAC_V2_APPS=notifuse : la query (email, hub_user_id) est signée telle qu\'elle part', async () => {
    process.env.HMAC_V2_APPS = 'notifuse';
    const { url, h } = await decouvrir();
    expect(url).toContain('?email=');
    exigeV2(h, 'notifuse-secret-test', 'GET', url);
  });
  it('variable absente : v1 sur `${ts}.`, comme avant', async () => {
    delete process.env.HMAC_V2_APPS;
    const { h } = await decouvrir();
    exigeV1(h, 'notifuse-secret-test');
  });
  it('seule prospection est en v2 : notifuse reste en v1', async () => {
    process.env.HMAC_V2_APPS = 'prospection';
    const { h } = await decouvrir();
    exigeV1(h, 'notifuse-secret-test');
  });
});
