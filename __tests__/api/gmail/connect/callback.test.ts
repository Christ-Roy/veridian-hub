/**
 * Tests /api/gmail/connect/callback — fin du flow OAuth Mail Sender.
 *
 * Couvre :
 *   - 307 vers /login si pas de session
 *   - 400 si code OR state missing
 *   - redirect vers settings/mail?status=denied si Google retourne error
 *   - redirect vers status=invalid_state si state cookie != param
 *   - redirect vers status=email_mismatch si email Google != email Hub
 *   - redirect vers status=connected + upsert Account si OK
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ouvrirJeton } from '@/lib/auth/jetons-comptes';

const sessionUser = {
  id: 'cuid_user',
  email: 'alice@example.com',
  name: 'Alice',
  image: null,
  supabaseUserId: 'uid',
};
const getCurrentUserMock = vi.fn();
vi.mock('@/lib/auth/get-user', () => ({
  getCurrentUser: () => getCurrentUserMock(),
  userUuid: (u: { supabaseUserId?: string }) => u.supabaseUserId ?? '',
}));

const upsertMock = vi.fn();
const findUniqueMock = vi.fn(async (): Promise<unknown> => null);
vi.mock('@/lib/prisma', () => ({
  prisma: {
    account: {
      upsert: (...args: unknown[]) => upsertMock(...(args as [unknown])),
      findUnique: (...args: unknown[]) => findUniqueMock(...(args as [])),
    },
  },
}));
vi.mock('@/lib/tenants/espace-du-compte', () => ({ espaceDuCompte: async () => ({ tenantId: 'tenant-alice', nom: 'Atelier', role: 'owner' }) }));
const limiteMock = vi.fn(async () => false);
vi.mock('@/lib/mail/profils', () => ({ limiteAtteinte: (...a: unknown[]) => limiteMock(...(a as [])) }));

const exchangeMailCodeMock = vi.fn();
vi.mock('@/lib/mail/gmail-oauth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/mail/gmail-oauth')>(
    '@/lib/mail/gmail-oauth',
  );
  return {
    ...actual,
    exchangeMailCode: (...args: unknown[]) =>
      exchangeMailCodeMock(...(args as [string, string])),
  };
});

const ORIGINAL_ENV = { ...process.env };

beforeEach(() => {
  vi.resetModules();
  process.env = { ...ORIGINAL_ENV };
  process.env.GOOGLE_MAIL_CLIENT_ID = 'cid';
  process.env.GOOGLE_MAIL_CLIENT_SECRET = 'secret';
  getCurrentUserMock.mockReset();
  upsertMock.mockReset();
  findUniqueMock.mockReset();
  findUniqueMock.mockResolvedValue(null);
  limiteMock.mockReset();
  limiteMock.mockResolvedValue(false);
  exchangeMailCodeMock.mockReset();
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

import { NextRequest } from 'next/server';

function makeReq(
  query: Record<string, string>,
  cookies: Record<string, string> = {},
): NextRequest {
  const url = new URL('https://hub.staging.veridian.site/api/gmail/connect/callback');
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  const req = new NextRequest(url);
  for (const [k, v] of Object.entries(cookies)) req.cookies.set(k, v);
  return req;
}

async function callRoute(req: NextRequest) {
  const route = await import('@/app/api/gmail/connect/callback/route');
  return route.GET(req);
}

describe('GET /api/gmail/connect/callback', () => {
  it('redirects to /login when no session', async () => {
    getCurrentUserMock.mockResolvedValueOnce(null);
    const res = await callRoute(makeReq({}));
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toContain('/login');
  });

  it('returns 400 when code or state missing', async () => {
    getCurrentUserMock.mockResolvedValue(sessionUser);
    const res = await callRoute(makeReq({}));
    expect(res.status).toBe(400);
  });

  it('redirects status=denied when Google returns error=access_denied', async () => {
    getCurrentUserMock.mockResolvedValue(sessionUser);
    const res = await callRoute(makeReq({ error: 'access_denied' }));
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toContain('status=denied');
  });

  it('redirects status=invalid_state when cookie state != param state', async () => {
    getCurrentUserMock.mockResolvedValue(sessionUser);
    const res = await callRoute(
      makeReq(
        { code: 'auth_code', state: 'param-state' },
        { 'mail-oauth-state': 'different-state' },
      ),
    );
    expect(res.headers.get('location')).toContain('status=invalid_state');
  });

  // VER-296 (19/12, Robert) : une boîte Gmail d'une autre adresse (boîte principale derrière un alias, boîte d'équipe) se relie ;
  // son adresse est gardée, et elle est rangée sous `gmail-envoi`, jamais `google` : elle n'ouvre aucune session.
  it('relie une boîte Gmail d\'une autre adresse, garde son adresse et son organisation, sans en faire une porte de connexion', async () => {
    getCurrentUserMock.mockResolvedValue(sessionUser);
    exchangeMailCodeMock.mockResolvedValueOnce({
      access_token: 'a', refresh_token: 'r', expires_at: Date.now() + 3600_000, id_token: 't',
      email: 'Prospection@Equipe.fr', sub: '999', granted_scope: 'openid email gmail.send',
    });
    const res = await callRoute(makeReq({ code: 'auth_code', state: 's' }, { 'mail-oauth-state': 's' }));
    expect(res.headers.get('location')).toContain('status=connected');
    const args = upsertMock.mock.calls[0][0];
    expect(args.where.provider_providerAccountId.provider).toBe('gmail-envoi');
    expect(args.create.provider).toBe('gmail-envoi');
    expect(args.create).toMatchObject({ userId: sessionUser.id, mailAddress: 'prospection@equipe.fr', mailTenantId: 'tenant-alice' });
  });

  it('VER-297 : la 6e boîte d\'une organisation freemium est refusée au consentement, rien n\'est gardé', async () => {
    getCurrentUserMock.mockResolvedValue(sessionUser);
    limiteMock.mockResolvedValueOnce(true);
    exchangeMailCodeMock.mockResolvedValueOnce({
      access_token: 'a', refresh_token: 'r', expires_at: Date.now() + 3600_000, id_token: 't',
      email: 'sixieme@equipe.fr', sub: '666', granted_scope: 'openid email gmail.send',
    });
    const res = await callRoute(makeReq({ code: 'auth_code', state: 's' }, { 'mail-oauth-state': 's' }));
    expect(res.headers.get('location')).toContain('status=limit_reached');
    expect(upsertMock).not.toHaveBeenCalled();
  });

  it('une boîte déjà reliée par une autre personne ne change pas de main', async () => {
    getCurrentUserMock.mockResolvedValue(sessionUser);
    findUniqueMock.mockResolvedValueOnce({ userId: 'cuid_autre' });
    exchangeMailCodeMock.mockResolvedValueOnce({
      access_token: 'a', refresh_token: 'r', expires_at: Date.now() + 3600_000, id_token: 't',
      email: 'prospection@equipe.fr', sub: '999', granted_scope: 'openid email gmail.send',
    });
    const res = await callRoute(makeReq({ code: 'auth_code', state: 's' }, { 'mail-oauth-state': 's' }));
    expect(res.headers.get('location')).toContain('status=deja_relie');
    expect(upsertMock).not.toHaveBeenCalled();
  });

  it('upserts Account and redirects status=connected on success', async () => {
    getCurrentUserMock.mockResolvedValue(sessionUser);
    exchangeMailCodeMock.mockResolvedValueOnce({
      access_token: 'access-fresh',
      refresh_token: 'refresh-fresh',
      expires_at: Date.now() + 3600_000,
      id_token: 'id-token',
      email: 'alice@example.com',
      sub: 'google_sub_alice',
      granted_scope: 'openid email https://www.googleapis.com/auth/gmail.send',
    });
    upsertMock.mockResolvedValueOnce({});

    const res = await callRoute(
      makeReq(
        { code: 'auth_code', state: 'st' },
        { 'mail-oauth-state': 'st' },
      ),
    );
    expect(res.headers.get('location')).toContain('status=connected');
    expect(upsertMock).toHaveBeenCalledOnce();
    const args = upsertMock.mock.calls[0][0];
    expect(args.where.provider_providerAccountId.provider).toBe('gmail-envoi');
    expect(args.where.provider_providerAccountId.providerAccountId).toBe('google_sub_alice');
    expect(args.update.mailSendScope).toContain('gmail.send');
    expect(args.update.mailSendNeedsReauth).toBe(false);
    // VER-290 : scellé, lié à sa ligne, jamais en clair dans l'écriture ; l'id_token n'est pas gardé.
    expect(args.create.refresh_token).toMatch(/^j1\./);
    expect(ouvrirJeton({ provider: 'gmail-envoi', providerAccountId: 'google_sub_alice' }, 'refresh_token', args.create.refresh_token)).toBe('refresh-fresh');
    expect(() => ouvrirJeton({ provider: 'gmail-envoi', providerAccountId: 'autre' }, 'refresh_token', args.create.refresh_token)).toThrow();
    expect(JSON.stringify(args)).not.toMatch(/refresh-fresh|access-fresh|id-token/);
  });

  it('redirects status=oauth_failed when exchange throws', async () => {
    getCurrentUserMock.mockResolvedValue(sessionUser);
    exchangeMailCodeMock.mockRejectedValueOnce(new Error('boom'));
    const res = await callRoute(
      makeReq(
        { code: 'c', state: 's' },
        { 'mail-oauth-state': 's' },
      ),
    );
    expect(res.headers.get('location')).toContain('status=oauth_failed');
  });

  // ─── Rebond cross-app Notifuse (fix 2026-05-30) ──────────────────────
  it('rebondit vers l\'URL absolue Notifuse avec mail_status=connected (return cookie)', async () => {
    getCurrentUserMock.mockResolvedValue(sessionUser);
    exchangeMailCodeMock.mockResolvedValueOnce({
      access_token: 'a',
      refresh_token: 'r',
      expires_at: Date.now() + 3600_000,
      id_token: 't',
      email: 'alice@example.com',
      sub: 'sub_alice',
      granted_scope: 'openid email gmail.send',
    });
    upsertMock.mockResolvedValueOnce({});
    const returnTo =
      'https://notifuse.app.veridian.site/console/workspace/ws_1/settings/mail-account';
    const res = await callRoute(
      makeReq(
        { code: 'c', state: 's' },
        { 'mail-oauth-state': 's', 'mail-oauth-return': returnTo },
      ),
    );
    const loc = res.headers.get('location') ?? '';
    // Rebond cross-domain vers Notifuse, PAS le fallback Hub.
    expect(loc).toContain('notifuse.app.veridian.site');
    expect(loc).toContain('mail_status=connected');
    expect(loc).not.toContain('hub.staging.veridian.site/dashboard/settings/mail');
  });

  it('propage mail_status=denied vers Notifuse quand l\'user refuse le consent', async () => {
    getCurrentUserMock.mockResolvedValue(sessionUser);
    const returnTo = 'https://notifuse.app.veridian.site/console/x/settings/mail-account';
    const res = await callRoute(
      makeReq(
        { error: 'access_denied' },
        { 'mail-oauth-return': returnTo },
      ),
    );
    const loc = res.headers.get('location') ?? '';
    expect(loc).toContain('notifuse.app.veridian.site');
    expect(loc).toContain('mail_status=denied');
  });

  it('ignore un return cookie hors allowlist et retombe sur le fallback Hub (défense en profondeur)', async () => {
    getCurrentUserMock.mockResolvedValue(sessionUser);
    exchangeMailCodeMock.mockResolvedValueOnce({
      access_token: 'a',
      refresh_token: 'r',
      expires_at: Date.now() + 3600_000,
      id_token: 't',
      email: 'alice@example.com',
      sub: 'sub_alice',
      granted_scope: 'openid email gmail.send',
    });
    upsertMock.mockResolvedValueOnce({});
    // Cookie altéré pointant hors allowlist : ne doit JAMAIS rediriger dessus.
    const res = await callRoute(
      makeReq(
        { code: 'c', state: 's' },
        { 'mail-oauth-state': 's', 'mail-oauth-return': 'https://evil.com/steal' },
      ),
    );
    const loc = res.headers.get('location') ?? '';
    expect(loc).not.toContain('evil.com');
    expect(loc).toContain('/dashboard/settings/mail');
    expect(loc).toContain('status=connected');
  });

  // ─── ANTI-RÉGRESSION 2026-05-25 ──────────────────────────────────────
  // Le router doit utiliser getHubBaseUrl(request.url) pour TOUS les
  // redirects post-callback (login + return + denied + invalid_state +
  // oauth_failed + email_mismatch + connected) au lieu de
  // NextResponse.redirect(new URL('/path', request.url)) brut qui produit
  // 0.0.0.0:3000 derrière Traefik → browser ERR_ADDRESS_INVALID.
  // Couvert par les tests getHubBaseUrl dans oauth-cookies.test.ts ;
  // ici on vérifie juste que la route IMPORTE bien le helper.
  it('importe getHubBaseUrl du module oauth-cookies (anti-régression Traefik post-callback)', async () => {
    const path = await import('node:path');
    const fs = await import('node:fs/promises');
    const filePath = path.resolve(
      process.cwd(),
      'app/api/gmail/connect/callback/route.ts',
    );
    const moduleSource = await fs.readFile(filePath, 'utf-8');
    expect(moduleSource).toContain('getHubBaseUrl');
  });
});
