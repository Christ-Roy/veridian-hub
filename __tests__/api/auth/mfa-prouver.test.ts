// @vitest-environment node
// Preuve MFA en un geste (VER-298, 3.3.1) : un admin déjà doté de la MFA, connecté par Google
// ou sans `mfaAt`, saisit son code tout de suite et obtient une session prouvée sans se déconnecter.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  auth: vi.fn(),
  lire: vi.fn(),
  envoyer: vi.fn(),
  verifier: vi.fn(),
  decode: vi.fn(),
  encode: vi.fn(),
}));

vi.mock('@/auth', () => ({ auth: m.auth }));
vi.mock('@/lib/prisma', () => ({ prisma: { user: { findUnique: m.lire } } }));
vi.mock('@/lib/mfa', () => ({
  issueAndSendMfaCode: m.envoyer,
  verifyMfaCode: m.verifier,
  MfaRateLimitError: class extends Error {},
}));
vi.mock('next-auth/jwt', () => ({ decode: m.decode, encode: m.encode }));

import { POST as envoyer } from '@/app/api/auth/mfa/prouver/envoyer/route';
import { POST as valider } from '@/app/api/auth/mfa/prouver/valider/route';

const UID = 'u-admin';
const t = () => Math.floor(Date.now() / 1000);
const NOM_COOKIE = 'authjs.session-token';

function requete(url: string, corps: unknown) {
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: `${NOM_COOKIE}=jeton-actuel` },
    body: JSON.stringify(corps),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('AUTH_SECRET', 'x'.repeat(40));
  m.auth.mockResolvedValue({ user: { id: UID, email: 'r@v', authAt: t() - 3600 } });
  m.lire.mockResolvedValue({ id: UID, email: 'r@v', mfaEnabled: true });
  m.envoyer.mockResolvedValue(undefined);
  m.decode.mockResolvedValue({ uid: UID, sid: 's1', authAt: t() - 3600, federe: undefined });
  m.encode.mockResolvedValue('jeton-neuf');
});

describe('POST /api/auth/mfa/prouver/envoyer', () => {
  it('sans session : 401', async () => {
    m.auth.mockResolvedValue(null);
    const r = await envoyer(requete('https://hub.test/api/auth/mfa/prouver/envoyer', {}));
    expect(r.status).toBe(401);
    expect(m.envoyer).not.toHaveBeenCalled();
  });

  it('session ouverte par le fournisseur d\'une organisation : refusée, rien n\'est envoyé', async () => {
    m.auth.mockResolvedValue({ user: { id: UID, email: 'r@v', federe: true } });
    const r = await envoyer(requete('https://hub.test/api/auth/mfa/prouver/envoyer', {}));
    expect(r.status).toBe(403);
    expect(m.envoyer).not.toHaveBeenCalled();
  });

  it('MFA pas encore activée : 400, l\'activation se fait dans les réglages', async () => {
    m.lire.mockResolvedValue({ id: UID, email: 'r@v', mfaEnabled: false });
    const r = await envoyer(requete('https://hub.test/api/auth/mfa/prouver/envoyer', {}));
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({ error: 'mfa_non_activee' });
  });

  it('MFA activée : le code part par mail', async () => {
    const r = await envoyer(requete('https://hub.test/api/auth/mfa/prouver/envoyer', {}));
    expect(r.status).toBe(200);
    expect(m.envoyer).toHaveBeenCalledWith({ id: UID, email: 'r@v' });
  });
});

describe('POST /api/auth/mfa/prouver/valider', () => {
  it('mauvais code : 401, aucune session réémise', async () => {
    m.verifier.mockResolvedValue(false);
    const r = await valider(requete('https://hub.test/api/auth/mfa/prouver/valider', { code: '123456' }));
    expect(r.status).toBe(401);
    expect(m.encode).not.toHaveBeenCalled();
    expect(r.headers.get('set-cookie')).toBeNull();
  });

  it('bon code : la MÊME session (même sid) est réémise avec mfaAt et authAt récents, sans déconnexion', async () => {
    m.verifier.mockResolvedValue(true);
    const avant = t();
    const r = await valider(requete('https://hub.test/api/auth/mfa/prouver/valider', { code: '123456' }));
    expect(r.status).toBe(200);
    expect(m.encode).toHaveBeenCalledTimes(1);
    const jeton = m.encode.mock.calls[0][0].token;
    expect(jeton.sid).toBe('s1');
    expect(jeton.uid).toBe(UID);
    expect(jeton.mfaAt).toBeGreaterThanOrEqual(avant);
    expect(jeton.authAt).toBeGreaterThanOrEqual(avant);
    expect(r.headers.get('set-cookie')).toContain('jeton-neuf');
  });

  it('une session ouverte par le fournisseur d\'une organisation ne se prouve pas ici', async () => {
    m.decode.mockResolvedValue({ uid: UID, sid: 's1', authAt: t(), federe: true });
    m.verifier.mockResolvedValue(true);
    const r = await valider(requete('https://hub.test/api/auth/mfa/prouver/valider', { code: '123456' }));
    expect(r.status).toBe(403);
    expect(m.encode).not.toHaveBeenCalled();
  });
});
