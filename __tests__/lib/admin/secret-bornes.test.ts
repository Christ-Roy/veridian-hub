// @vitest-environment node
// Bornes de la clé statique x-admin-secret (VER-298, 2.3.3) : la clé ne passe que depuis les adresses de la flotte.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock('@/lib/admin/session-admin', () => ({ sessionAdmin: m.session }));
vi.mock('@/lib/auth/rate-limit', () => ({
  adminApiLimiter: {
    depasse: vi.fn(async () => ({ ok: true })),
    enforce: vi.fn(async () => ({ ok: true })),
  },
  extractClientIp: () => '',
  shouldBypassRateLimit: () => false,
}));

import { ipCleAutorisee } from '@/lib/admin/secret-bornes';
import { authenticateAdmin } from '@/lib/admin/authenticate';

const BASTION = '203.0.113.50';
const CLE = 'c'.repeat(40);

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('ADMIN_SECRET', CLE);
  m.session.mockResolvedValue({ ok: false, raison: 'non_connecte' });
});

describe('ipCleAutorisee', () => {
  it('variable absente : comportement inchangé, avertissement journalisé', () => {
    expect(ipCleAutorisee('198.51.100.7', undefined)).toEqual({ ok: true, absente: true });
  });

  it('variable vide : même chose que absente', () => {
    expect(ipCleAutorisee('198.51.100.7', '   ')).toEqual({ ok: true, absente: true });
  });

  it('une adresse du tailnet (100.64.0.0/10) passe toujours', () => {
    expect(ipCleAutorisee('100.100.1.2', BASTION).ok).toBe(true);
    expect(ipCleAutorisee('100.127.255.254', BASTION).ok).toBe(true);
  });

  it('juste hors du tailnet : refusée', () => {
    expect(ipCleAutorisee('100.128.0.1', BASTION).ok).toBe(false);
    expect(ipCleAutorisee('100.63.255.255', BASTION).ok).toBe(false);
  });

  it('l\'adresse publique du bastion, listée, passe', () => {
    expect(ipCleAutorisee(BASTION, BASTION).ok).toBe(true);
  });

  it('une adresse publique non listée est refusée', () => {
    expect(ipCleAutorisee('198.51.100.7', BASTION).ok).toBe(false);
  });

  it('une plage CIDR listée est reconnue, et seulement elle', () => {
    expect(ipCleAutorisee('192.0.2.77', '192.0.2.0/24').ok).toBe(true);
    expect(ipCleAutorisee('192.0.3.1', '192.0.2.0/24').ok).toBe(false);
  });

  it('une adresse inconnue ou illisible est refusée', () => {
    expect(ipCleAutorisee('unknown', BASTION).ok).toBe(false);
  });

  it('une entrée illisible est ignorée sans ouvrir la porte', () => {
    expect(ipCleAutorisee('198.51.100.7', 'pas-une-ip, 999.1.1.1/8').ok).toBe(false);
  });
});

describe('authenticateAdmin avec x-admin-secret', () => {
  it('clé juste depuis une adresse hors flotte, variable posée : refusée (401)', async () => {
    vi.stubEnv('ADMIN_IP_AUTORISEES', BASTION);
    const { NextRequest } = await import('next/server');
    const req = new NextRequest('https://hub.test/api/admin/x', {
      headers: { 'x-admin-secret': CLE, 'x-forwarded-for': '198.51.100.7' },
    });
    const g = await authenticateAdmin(req);
    expect(g.ok).toBe(false);
    if (!g.ok) expect(g.response.status).toBe(401);
  });

  it('clé juste depuis le tailnet : acceptée, usage journalisé', async () => {
    vi.stubEnv('ADMIN_IP_AUTORISEES', BASTION);
    const spy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const { NextRequest } = await import('next/server');
    const req = new NextRequest('https://hub.test/api/admin/x', {
      headers: { 'x-admin-secret': CLE, 'x-forwarded-for': '100.100.1.2' },
    });
    const g = await authenticateAdmin(req);
    expect(g.ok).toBe(true);
    expect(spy.mock.calls.some((c) => String(c[0]).includes('[admin-secret]'))).toBe(true);
    spy.mockRestore();
  });
});
