// @vitest-environment node
// Audience `coffre` de l'échange RFC 8693 (VER-284 / VER-283) : compte de service d'une organisation, personne selon son rôle,
// refus plateforme et autre organisation, jeton lisible par le Worker coffre-clients.
import { decodeJwt } from 'jose';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  svc: null as null | { compteId: string; tenantId: string | null; clientId: string; scopes: string[]; expiresAt: Date },
  acces: null as null | { hubUserId: string; email: string; clientId: string; preuve: Record<string, unknown> },
  role: null as null | 'owner' | 'admin' | 'member',
  ecrire: vi.fn(),
  mcpApp: vi.fn(),
}));

vi.mock('@/lib/mcp/comptes-service', async (orig) => ({
  ...(await orig<typeof import('@/lib/mcp/comptes-service')>()),
  verifierJetonService: async () => m.svc,
}));
vi.mock('@/lib/mcp/oauth', async (orig) => ({
  ...(await orig<typeof import('@/lib/mcp/oauth')>()),
  verifierAcces: async () => m.acces,
}));
vi.mock('@/lib/delegation/interrupteur', () => ({ roleAuHub: async () => m.role }));
vi.mock('@/lib/federation/obligation', () => ({ fermees: async () => [] }));
vi.mock('@/lib/tenant-apps/acces', () => ({ appAccessible: async () => true }));

import { echangerPourApp } from '@/lib/mcp/echange';
import { verifierJeton } from '@/workers/coffre-clients/src/jeton';

const ORG = '11111111-1111-4111-8111-111111111111';
const AUTRE = '22222222-2222-4222-8222-222222222222';
const ISS = 'https://app.veridian.site';
const ANCIEN = { ...process.env };
let jwk: Record<string, unknown>;

function db(extra: Record<string, unknown> = {}) {
  return {
    oauthToken: { findUnique: async () => ({ expiresAt: new Date(Date.now() + 600_000) }) },
    mcpApp: { findUnique: m.mcpApp },
    auditLog: { create: async (x: unknown) => (m.ecrire(x), x) },
    ...extra,
  } as never;
}

const base = (o: Record<string, string | undefined>) => ({ subject_token_type: 'urn:ietf:params:oauth:token-type:access_token', audience: 'coffre', veridian_org: ORG, ...o });

beforeAll(async () => {
  const { generateKeyPair, exportJWK: ex } = await import('jose');
  const { privateKey } = await generateKeyPair('ES256', { extractable: true });
  jwk = { ...(await ex(privateKey)), kid: 'cle-echange-test', alg: 'ES256', use: 'sig' };
  process.env.MCP_SIGNING_JWK = JSON.stringify(jwk);
  process.env.AUTH_URL = ISS;
});

beforeEach(() => {
  m.svc = { compteId: 'cpt-1', tenantId: ORG, clientId: 'cli-1', scopes: ['coffre:lecture', 'coffre:ecriture'], expiresAt: new Date(Date.now() + 900_000) };
  m.acces = { hubUserId: 'hub-robert', email: 'r@veridian.site', clientId: 'cli-1', preuve: {} };
  m.role = 'owner';
  m.ecrire.mockReset();
  m.mcpApp.mockReset();
});

async function verifieLeWorker(token: string) {
  const pub = { ...jwk };
  delete pub.d;
  return verifierJeton(token, { issuer: ISS, maintenant: Math.floor(Date.now() / 1000), obtenirJwks: async () => ({ keys: [pub] }) });
}

describe('audience coffre : compte de service d\'une organisation', () => {
  it('jeton d\'audience coffre, lié à l\'organisation, portée accordée, 5 minutes au plus ; le Worker l\'accepte', async () => {
    const r = await echangerPourApp(db(), base({ subject_token: 'mcps_x', scope: 'coffre:lecture' }), process.env);
    const c = decodeJwt(r.access_token);
    expect(c.aud).toBe('coffre');
    expect(c.veridian_org).toBe(ORG);
    expect(c.veridian_sujet).toBe('service');
    expect(c.exp! - c.iat!).toBeLessThanOrEqual(300);
    expect(r.scope).toBe('coffre:lecture');
    const worker = await verifieLeWorker(r.access_token);
    expect(worker.veridian_org).toBe(ORG);
    expect(worker.scope).toEqual(['coffre:lecture']);
    expect(m.mcpApp).not.toHaveBeenCalled();
  });

  it('un compte PLATEFORME n\'a aucun accès au coffre d\'une organisation', async () => {
    m.svc = { ...m.svc!, tenantId: null };
    await expect(echangerPourApp(db(), base({ subject_token: 'mcps_x', scope: 'coffre:lecture' }), process.env)).rejects.toMatchObject({ code: 'invalid_target' });
  });

  it('un compte d\'une autre organisation : refusé', async () => {
    m.svc = { ...m.svc!, tenantId: AUTRE };
    await expect(echangerPourApp(db(), base({ subject_token: 'mcps_x', scope: 'coffre:lecture' }), process.env)).rejects.toMatchObject({ code: 'invalid_target' });
  });

  it('une portée que le compte n\'a pas : refusée', async () => {
    await expect(echangerPourApp(db(), base({ subject_token: 'mcps_x', scope: 'coffre:gestion' }), process.env)).rejects.toMatchObject({ code: 'invalid_scope' });
  });

  it('une portée inconnue du coffre : refusée ; sans organisation : refusé', async () => {
    await expect(echangerPourApp(db(), base({ subject_token: 'mcps_x', scope: 'coffre:admin' }), process.env)).rejects.toMatchObject({ code: 'invalid_scope' });
    await expect(echangerPourApp(db(), base({ subject_token: 'mcps_x', scope: 'coffre:lecture', veridian_org: undefined }), process.env)).rejects.toMatchObject({ code: 'invalid_request' });
  });
});

describe('audience coffre : personne selon son rôle', () => {
  it('propriétaire : écriture et gestion accordées', async () => {
    const r = await echangerPourApp(db(), base({ subject_token: 'mcpt_x', scope: 'coffre:lecture coffre:ecriture coffre:gestion' }), process.env);
    const c = decodeJwt(r.access_token);
    expect(c.veridian_sujet).toBe('personne');
    expect(c.veridian_org).toBe(ORG);
    expect(await verifieLeWorker(r.access_token)).toMatchObject({ veridian_sujet: 'personne', scope: ['coffre:lecture', 'coffre:ecriture', 'coffre:gestion'] });
  });

  it('membre : lecture seulement, l\'écriture est refusée', async () => {
    m.role = 'member';
    await expect(echangerPourApp(db(), base({ subject_token: 'mcpt_x', scope: 'coffre:ecriture' }), process.env)).rejects.toMatchObject({ code: 'invalid_scope' });
    const r = await echangerPourApp(db(), base({ subject_token: 'mcpt_x', scope: 'coffre:lecture' }), process.env);
    expect(r.scope).toBe('coffre:lecture');
  });

  it('une personne qui n\'est pas membre : refusée', async () => {
    m.role = null;
    await expect(echangerPourApp(db(), base({ subject_token: 'mcpt_x', scope: 'coffre:lecture' }), process.env)).rejects.toMatchObject({ code: 'invalid_target' });
  });
});

describe('audience coffre : le registre des apps reste intact', () => {
  it('une autre audience passe toujours par le registre mcp_apps', async () => {
    m.mcpApp.mockResolvedValue(null);
    await expect(echangerPourApp(db(), { subject_token: 'mcps_x', subject_token_type: 'urn:ietf:params:oauth:token-type:access_token', audience: 'twenty' }, process.env)).rejects.toMatchObject({ code: 'invalid_target' });
    expect(m.mcpApp).toHaveBeenCalled();
  });
});
