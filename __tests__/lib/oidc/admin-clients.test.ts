/**
 * Inscription des clients OIDC (admin seul). Validation stricte des URI ; le secret n'est rendu qu'à la création et à la rotation, stocké
 * chiffré, jamais relu par la liste ni écrit au journal d'audit.
 */
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ garde: vi.fn(), lignes: [] as Array<Record<string, unknown>>, audit: [] as unknown[] }));
vi.mock('@/lib/admin/authenticate', () => ({ authenticateAdmin: m.garde }));
vi.mock('@/lib/prisma', () => {
  const pick = (l: Record<string, unknown>, select?: Record<string, boolean>) => (select ? Object.fromEntries(Object.keys(select).map((k) => [k, l[k]])) : l);
  return {
    prisma: {
      oidcClient: {
        findMany: async ({ select }: { select: Record<string, boolean> }) => m.lignes.map((l) => pick(l, select)),
        findUnique: async ({ where }: { where: { clientId: string } }) => m.lignes.find((l) => l.clientId === where.clientId) ?? null,
        create: async ({ data, select }: { data: Record<string, unknown>; select: Record<string, boolean> }) => {
          const l = { actif: true, createdAt: new Date(), updatedAt: new Date(), secretTourneLe: null, ...data };
          m.lignes.push(l);
          return pick(l, select);
        },
        update: async ({ where, data, select }: { where: { clientId: string }; data: Record<string, unknown>; select: Record<string, boolean> }) => {
          const l = m.lignes.find((x) => x.clientId === where.clientId)!;
          Object.assign(l, data);
          return pick(l, select);
        },
        deleteMany: async ({ where }: { where: { clientId: string } }) => {
          const n = m.lignes.length;
          m.lignes = m.lignes.filter((l) => l.clientId !== where.clientId);
          return { count: n - m.lignes.length };
        },
      },
      auditLog: { create: async (x: unknown) => (m.audit.push(x), x) },
    },
  };
});

import { DELETE, GET, PATCH, POST } from '@/app/api/admin/oidc-clients/route';
import { CHAMPS_VUE, uriPermise } from '@/lib/oidc/clients';
import { dechiffrerSecret } from '@/lib/oidc/secrets-clients';

const SECRET = 'secret-de-test-assez-long-pour-hkdf-0123456789';
const req = (methode: string, corps?: unknown, qs = '') =>
  new NextRequest(`https://app.veridian.site/api/admin/oidc-clients${qs}`, { method: methode, headers: { 'content-type': 'application/json', 'x-admin-secret': 'x' }, ...(corps !== undefined ? { body: JSON.stringify(corps) } : {}) });
const valide = { app: 'analytics', redirect_uris: ['https://analytics.veridian.site/api/auth/oauth2/callback/veridian'], backchannel_logout_uri: 'https://analytics.veridian.site/api/hub/oidc/backchannel' };

beforeEach(() => {
  vi.stubEnv('AUTH_SECRET', SECRET);
  m.lignes = [];
  m.audit = [];
  m.garde.mockReset().mockResolvedValue({ ok: true, sessionEmail: null });
});

describe('validation des URI', () => {
  it.each([
    ['https://analytics.veridian.site/cb', true],
    ['https://veridian.site/cb', true],
    ['http://localhost:3000/cb', true],
    ['https://127.0.0.1:8443/cb', true],
    ['http://analytics.veridian.site/cb', false],
    ['https://evil.com/cb', false],
    ['https://veridian.site.evil.com/cb', false],
    ['https://evilveridian.site/cb', false],
    ['https://user:pass@app.veridian.site/cb', false],
    ['https://app.veridian.site/cb#frag', false],
    ['javascript:alert(1)', false],
  ])('%s → %s', (u, attendu) => {
    expect(uriPermise(u)).toBe(attendu);
  });

  it('back-channel : https obligatoire, même en local', () => {
    expect(uriPermise('http://localhost:3000/bc', { httpLocal: false })).toBe(false);
    expect(uriPermise('https://localhost:3000/bc', { httpLocal: false })).toBe(true);
  });
});

describe('/api/admin/oidc-clients', () => {
  it('sans garde admin : la réponse du gardien, rien écrit', async () => {
    m.garde.mockResolvedValue({ ok: false, response: new Response('{"error":"unauthorized"}', { status: 401 }) });
    expect((await POST(req('POST', valide))).status).toBe(401);
    expect((await GET(req('GET'))).status).toBe(401);
    expect(m.lignes).toHaveLength(0);
  });

  it('la lecture d’admin ne sélectionne jamais le secret, même chiffré', () => {
    expect(Object.keys(CHAMPS_VUE)).not.toContain('secretChiffre');
  });

  it('création : secret rendu une fois, stocké chiffré, déchiffrable ; liste et audit sans secret', async () => {
    const r = await POST(req('POST', valide));
    expect(r.status).toBe(201);
    const j = await r.json();
    expect(j.client.client_id).toMatch(/^analytics-/);
    expect(typeof j.client_secret).toBe('string');
    const ligne = m.lignes[0];
    expect(ligne.secretChiffre).not.toContain(j.client_secret);
    expect(dechiffrerSecret(ligne.secretChiffre as string)).toBe(j.client_secret);

    const liste = await (await GET(req('GET'))).text();
    expect(liste).not.toContain(j.client_secret);
    expect(liste).not.toContain(ligne.secretChiffre as string);
    expect(liste).not.toMatch(/secret_chiffre|secretChiffre|client_secret/);
    expect(JSON.stringify(m.audit)).not.toContain(j.client_secret);
    expect(JSON.stringify(m.audit)).not.toContain(ligne.secretChiffre as string);
  });

  it.each([
    [{ ...valide, redirect_uris: ['https://evil.com/cb'] }],
    [{ ...valide, redirect_uris: [] }],
    [{ ...valide, backchannel_logout_uri: 'http://analytics.veridian.site/bc' }],
    [{ ...valide, backchannel_logout_uri: 'http://localhost:3000/bc' }],
    [{ ...valide, app: 'Analytics!' }],
    [{ ...valide, client_secret: 'imposé' }],
    [{ ...valide, client_id: 'imposé' }],
  ])('corps refusé (400), rien écrit : %j', async (corps) => {
    expect((await POST(req('POST', corps))).status).toBe(400);
    expect(m.lignes).toHaveLength(0);
  });

  it('rotation : nouveau secret rendu une fois, l’ancien ne déchiffre plus la ligne', async () => {
    const cree = await (await POST(req('POST', valide))).json();
    const r = await PATCH(req('PATCH', { client_id: cree.client.client_id, action: 'tourner' }));
    const j = await r.json();
    expect(r.status).toBe(200);
    expect(j.client_secret).not.toBe(cree.client_secret);
    expect(dechiffrerSecret(m.lignes[0].secretChiffre as string)).toBe(j.client_secret);
    expect(j.client.secret_tourne_le).not.toBeNull();
  });

  it('désactiver : actif faux, aucun secret rendu ; client inconnu : 404 ; retrait', async () => {
    const cree = await (await POST(req('POST', valide))).json();
    const j = await (await PATCH(req('PATCH', { client_id: cree.client.client_id, action: 'desactiver' }))).json();
    expect(j.client.actif).toBe(false);
    expect(j.client_secret).toBeUndefined();
    expect((await PATCH(req('PATCH', { client_id: 'inconnu', action: 'desactiver' }))).status).toBe(404);
    expect(await (await DELETE(req('DELETE', undefined, `?client_id=${cree.client.client_id}`))).json()).toEqual({ retires: 1 });
    expect(m.lignes).toHaveLength(0);
  });
});
