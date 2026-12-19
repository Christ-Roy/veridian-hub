// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { RateLimiter } from '@/lib/auth/rate-limit';

const m = vi.hoisted(() => ({
  send: vi.fn(),
  prouver: vi.fn(),
  aiguiller: vi.fn(),
  audit: vi.fn(),
}));
vi.mock('@/lib/email/send', () => ({ sendMail: (...a: unknown[]) => m.send(...a) }));
vi.mock('@/lib/auth/email-proof-provider', () => ({ prouverParMail: (...a: unknown[]) => m.prouver(...a) }));
vi.mock('@/lib/federation/connexion', () => ({ aiguiller: (...a: unknown[]) => m.aiguiller(...a) }));
vi.mock('@/lib/admin/audit-log', () => ({ writeAuditLog: (...a: unknown[]) => m.audit(...a) }));

import { demanderCodeConnexion, verifierCodeConnexion } from '@/lib/auth/connexion-code';

const ENV = { AUTH_SECRET: 'x'.repeat(40) } as NodeJS.ProcessEnv;
const MAINTENANT = new Date('2026-12-15T10:00:00Z');

/** Base en mémoire : seules les lignes et les écritures que le module utilise. */
function fauxDb(init: { users?: Array<Record<string, unknown>>; secondaires?: string[] } = {}) {
  const codes = new Map<string, { cle: string; codeEmpreinte: string; essais: number; expireLe: Date }>();
  const users = [...(init.users ?? [])];
  const secondaires = init.secondaires ?? [];
  const db = {
    connexionCode: {
      upsert: async ({ where, create, update }: { where: { cle: string }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
        const v = { ...(codes.get(where.cle) ?? create), ...(codes.has(where.cle) ? update : {}) } as never;
        codes.set(where.cle, v);
        return v;
      },
      findUnique: async ({ where }: { where: { cle: string } }) => codes.get(where.cle) ?? null,
      updateMany: async ({ where, data }: { where: { cle: string; expireLe: { gt: Date }; essais: { lt: number } }; data: { essais: { increment: number } } }) => {
        const l = codes.get(where.cle);
        if (!l || !(l.expireLe > where.expireLe.gt) || !(l.essais < where.essais.lt)) return { count: 0 };
        l.essais += data.essais.increment;
        return { count: 1 };
      },
      deleteMany: async ({ where }: { where: { cle: string; codeEmpreinte?: string } }) => {
        const l = codes.get(where.cle);
        if (!l || (where.codeEmpreinte !== undefined && l.codeEmpreinte !== where.codeEmpreinte)) return { count: 0 };
        codes.delete(where.cle);
        return { count: 1 };
      },
    },
    user: {
      findUnique: async ({ where }: { where: { email?: string; id?: string } }) =>
        users.find((u) => (where.email ? u.email === where.email : u.id === where.id)) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const u = { ...data, emailVerified: data.emailVerified ?? null };
        users.push(u);
        return u;
      },
    },
    userEmail: {
      findFirst: async ({ where }: { where: { email: string } }) => (secondaires.includes(where.email) ? { userId: 'autre' } : null),
    },
  };
  return { db: db as never, codes, users };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(RateLimiter.prototype, 'enforce').mockResolvedValue({ ok: true, remaining: 1, resetAt: 0 } as never);
  m.send.mockResolvedValue(undefined);
  m.aiguiller.mockResolvedValue(null);
  m.prouver.mockResolvedValue(0);
  m.audit.mockResolvedValue(undefined);
});

/** Le code en clair : seul le mail le porte, la base n'en garde que l'empreinte. */
const codeEnvoye = (): string => {
  const corps = m.send.mock.calls.at(-1)?.[0] as { text: string } | undefined;
  return corps?.text.match(/\b(\d{6})\b/)?.[1] ?? '';
};

describe('demander un code', () => {
  it('envoie un code à 6 chiffres, et ne garde que son empreinte', async () => {
    const { db, codes } = fauxDb();
    const r = await demanderCodeConnexion(db, ' Stagiaire@Yahoo.fr ', { env: ENV, now: MAINTENANT });
    expect(r).toEqual({ etat: 'demande' });
    expect(m.send).toHaveBeenCalledTimes(1);
    expect(m.send.mock.calls[0][0].to).toBe('stagiaire@yahoo.fr');
    const code = codeEnvoye();
    expect(code).toMatch(/^\d{6}$/);
    const ligne = [...codes.values()][0];
    expect(JSON.stringify(ligne)).not.toContain(code);
    expect(ligne.codeEmpreinte).toMatch(/^[0-9a-f]{64}$/);
  });

  it("la réponse est la même pour une adresse connue et une adresse inconnue (pas d'énumération)", async () => {
    const connu = fauxDb({ users: [{ id: 'u1', email: 'jean@x.fr', emailVerified: null }] });
    const inconnu = fauxDb();
    expect(await demanderCodeConnexion(connu.db, 'jean@x.fr', { env: ENV, now: MAINTENANT })).toEqual({ etat: 'demande' });
    expect(await demanderCodeConnexion(inconnu.db, 'nouveau@x.fr', { env: ENV, now: MAINTENANT })).toEqual({ etat: 'demande' });
    expect(m.send).toHaveBeenCalledTimes(2);
  });

  it('domaine d\'une organisation à connexion obligatoire : aiguille vers son fournisseur, aucun mail', async () => {
    m.aiguiller.mockResolvedValue({ tenantId: 't1', porte: 'acme' });
    const { db, codes } = fauxDb();
    expect(await demanderCodeConnexion(db, 'rh@acme.fr', { env: ENV, now: MAINTENANT })).toEqual({ etat: 'fournisseur', vers: '/connexion/acme' });
    expect(m.send).not.toHaveBeenCalled();
    expect(codes.size).toBe(0);
  });

  it('au-delà du débit par adresse : refus, aucun mail', async () => {
    vi.spyOn(RateLimiter.prototype, 'enforce').mockResolvedValue({ ok: false, remaining: 0, resetAt: 0, retryAfterSeconds: 60 } as never);
    const { db } = fauxDb();
    expect(await demanderCodeConnexion(db, 'a@x.fr', { env: ENV, now: MAINTENANT })).toEqual({ etat: 'trop' });
    expect(m.send).not.toHaveBeenCalled();
  });
});

describe('vérifier un code', () => {
  async function avecCode(init?: Parameters<typeof fauxDb>[0]) {
    const f = fauxDb(init);
    await demanderCodeConnexion(f.db, 'jean@x.fr', { env: ENV, now: MAINTENANT });
    return { ...f, code: codeEnvoye() };
  }

  it('bon code, compte existant non prouvé : entre, adresse prouvée, code consommé', async () => {
    const f = await avecCode({ users: [{ id: 'u1', email: 'jean@x.fr', emailVerified: null, mfaEnabled: false }] });
    const r = await verifierCodeConnexion(f.db, 'jean@x.fr', f.code, { env: ENV, now: MAINTENANT });
    expect(r).toMatchObject({ etat: 'ok', user: { id: 'u1', email: 'jean@x.fr' } });
    expect(m.prouver).toHaveBeenCalledWith(f.db, 'u1');
    expect(f.codes.size).toBe(0);
    expect(await verifierCodeConnexion(f.db, 'jean@x.fr', f.code, { env: ENV, now: MAINTENANT })).toEqual({ etat: 'invalide' });
  });

  it('adresse inconnue : crée le compte comme une inscription (hub_user_id = supabaseUserId, adresse prouvée)', async () => {
    const f = await avecCode();
    const alCreation = vi.fn();
    const r = await verifierCodeConnexion(f.db, 'jean@x.fr', f.code, { env: ENV, now: MAINTENANT, alCreation });
    expect(r.etat).toBe('ok');
    const u = f.users[0] as Record<string, unknown>;
    expect(u.email).toBe('jean@x.fr');
    expect(u.supabaseUserId).toBe(u.id);
    expect(u.emailVerified).toEqual(MAINTENANT);
    expect(alCreation).toHaveBeenCalledWith(expect.objectContaining({ id: u.id }));
  });

  it('mauvais code : refusé, et les essais s\'épuisent (cinq), même le bon code ensuite ne passe plus', async () => {
    const f = await avecCode();
    const faux = f.code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) expect(await verifierCodeConnexion(f.db, 'jean@x.fr', faux, { env: ENV, now: MAINTENANT })).toEqual({ etat: 'invalide' });
    expect(await verifierCodeConnexion(f.db, 'jean@x.fr', f.code, { env: ENV, now: MAINTENANT })).toEqual({ etat: 'invalide' });
    expect(f.users).toHaveLength(0);
  });

  it('code expiré (10 min) : refusé', async () => {
    const f = await avecCode();
    const apres = new Date(MAINTENANT.getTime() + 11 * 60_000);
    expect(await verifierCodeConnexion(f.db, 'jean@x.fr', f.code, { env: ENV, now: apres })).toEqual({ etat: 'invalide' });
  });

  it('format non valable : refusé sans brûler le code', async () => {
    const f = await avecCode();
    expect(await verifierCodeConnexion(f.db, 'jean@x.fr', '12345', { env: ENV, now: MAINTENANT })).toEqual({ etat: 'invalide' });
    expect(await verifierCodeConnexion(f.db, 'jean@x.fr', f.code, { env: ENV, now: MAINTENANT })).toMatchObject({ etat: 'ok' });
  });

  it('compte protégé par la double vérification : pas de session, code consommé', async () => {
    const f = await avecCode({ users: [{ id: 'u1', email: 'jean@x.fr', emailVerified: MAINTENANT, mfaEnabled: true }] });
    expect(await verifierCodeConnexion(f.db, 'jean@x.fr', f.code, { env: ENV, now: MAINTENANT })).toEqual({ etat: 'mfa' });
    expect(f.codes.size).toBe(0);
  });

  it("adresse secondaire d'un autre compte : refusé, aucun compte créé", async () => {
    const f = await avecCode({ secondaires: ['jean@x.fr'] });
    expect(await verifierCodeConnexion(f.db, 'jean@x.fr', f.code, { env: ENV, now: MAINTENANT })).toEqual({ etat: 'secondaire' });
    expect(f.users).toHaveLength(0);
  });
});
