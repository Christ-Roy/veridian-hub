import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/identity/push-user', () => ({ pushUserToApps: vi.fn(async () => ({})) }));

import { pushUserToApps } from '@/lib/identity/push-user';
import { isAuthRecent, PREUVE_COMPTE_S } from '@/lib/auth/recent-auth';
import { isSessionRevoked, revokeAllSessions, revoquerSession, sidDe } from '@/lib/auth/session-revocation';

vi.mock('@/auth', () => ({ auth: vi.fn() }));

const avec = (row: unknown, revoquees: string[] = []) =>
  ({ user: { findUnique: vi.fn(async () => row) }, sessionRevoquee: { findUnique: vi.fn(async ({ where }: { where: { sid: string } }) => (revoquees.includes(where.sid) ? { sid: where.sid } : null)) } }) as never;
const T = 1_800_000_000;

describe('isSessionRevoked', () => {
  it('compte supprimé : révoquée', async () => {
    expect(await isSessionRevoked(avec(null), { uid: 'u', authAt: T })).toBe(true);
  });
  it('rien de posé : valable', async () => {
    expect(await isSessionRevoked(avec({ sessionsValidAfter: null }), { uid: 'u', authAt: T })).toBe(false);
  });
  it('connexion avant la révocation : révoquée ; après : valable', async () => {
    const r = avec({ sessionsValidAfter: new Date(T * 1000) });
    expect(await isSessionRevoked(r, { uid: 'u', authAt: T - 1 })).toBe(true);
    expect(await isSessionRevoked(r, { uid: 'u', authAt: T })).toBe(false);
  });
  it('un iat réécrit après la révocation ne sauve pas une vieille connexion', async () => {
    const r = avec({ sessionsValidAfter: new Date(T * 1000) });
    const relu = { uid: 'u', authAt: T - 1, iat: T + 3600 } as never;
    expect(await isSessionRevoked(r, relu)).toBe(true);
  });
  it('jeton sans date : révoquée dès qu\'une révocation existe', async () => {
    expect(await isSessionRevoked(avec({ sessionsValidAfter: new Date(T * 1000) }), { uid: 'u' })).toBe(true);
  });
  it('impersonation : hors révocation du compte, mais pas d\'un compte supprimé', async () => {
    const r = avec({ sessionsValidAfter: new Date(T * 1000) });
    expect(await isSessionRevoked(r, { uid: 'u', authAt: T - 9, impersonated: true })).toBe(false);
    expect(await isSessionRevoked(avec(null), { uid: 'u', authAt: T, impersonated: true })).toBe(true);
  });
  it('base en panne : on ne déconnecte personne', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const p = { user: { findUnique: vi.fn(async () => { throw new Error('down'); }) } } as never;
    expect(await isSessionRevoked(p, { uid: 'u', authAt: T })).toBe(false);
  });
});

describe('revokeAllSessions', () => {
  it('pose la date et demande aux apps de couper leurs sessions', async () => {
    const update = vi.fn(async () => ({}));
    const poignees = vi.fn(async () => ({ count: 2 }));
    expect((await revokeAllSessions({ user: { update }, delegationGrant: { updateMany: poignees } } as never, { id: 'u', supabaseUserId: 'uuid' })).appsEnEchec).toEqual([]);
    expect((poignees.mock.calls[0] as never as [{ where: object }])[0].where, 'plus aucune app n\'agit en son nom').toEqual({ hubUserId: 'uuid', revoqueLe: null });
    expect((update.mock.calls[0] as never as [{ data: { sessionsValidAfter: Date } }])[0].data.sessionsValidAfter).toBeInstanceOf(Date);
    expect(pushUserToApps).toHaveBeenCalledWith({ hubUserId: 'uuid', revokeSessions: true });
  });
});

describe('revokeAllSessions, poignées', () => {
  it('une panne des poignées se dit, et n\'empêche pas de couper les sessions', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const r = await revokeAllSessions({ user: { update: vi.fn(async () => ({})) }, delegationGrant: { updateMany: vi.fn(async () => { throw new Error('base'); }) } } as never, { id: 'u', supabaseUserId: 'uuid2' });
    expect(r.appsEnEchec).toEqual(['delegation']);
    expect(pushUserToApps).toHaveBeenCalledWith({ hubUserId: 'uuid2', revokeSessions: true });
  });
});

describe('isAuthRecent', () => {
  it('borne la preuve récente', () => {
    const now = T * 1000;
    expect(isAuthRecent(T - 60, PREUVE_COMPTE_S, now)).toBe(true);
    expect(isAuthRecent(T - PREUVE_COMPTE_S - 1, PREUVE_COMPTE_S, now)).toBe(false);
    expect(isAuthRecent(undefined, PREUVE_COMPTE_S, now)).toBe(false);
  });
});

describe('session précise révoquée (12/12 : un cookie copié survivait à la déconnexion)', () => {
  it('toutes les copies d\'un cookie ont le même sid ; une autre connexion en a un autre', () => {
    const jeton = { uid: 'u', authAt: T, sid: 'aaaaaaaa-1111-4222-8333-444444444444' };
    expect(sidDe({ ...jeton })).toBe(sidDe(jeton));
    expect(sidDe({ ...jeton, sid: 'bbbbbbbb-1111-4222-8333-444444444444' })).not.toBe(sidDe(jeton));
  });

  it('un jeton d\'avant le correctif (sans sid) en reçoit un dérivé, stable, distinct par connexion et par emprunt', () => {
    expect(sidDe({ uid: 'u', authAt: T })).toBe(sidDe({ uid: 'u', authAt: T }));
    expect(sidDe({ uid: 'u', authAt: T })).not.toBe(sidDe({ uid: 'u', authAt: T + 1 }));
    expect(sidDe({ uid: 'u', authAt: T, empruntId: 'e1' })).not.toBe(sidDe({ uid: 'u', authAt: T }));
    expect(sidDe({ authAt: T })).toBeNull();
  });

  it('la session déconnectée est refusée, une autre session du même compte reste valable', async () => {
    const deconnectee = { uid: 'u', authAt: T, sid: 'aaaaaaaa-1111-4222-8333-444444444444' };
    const autre = { uid: 'u', authAt: T, sid: 'cccccccc-1111-4222-8333-444444444444' };
    const r = avec({ sessionsValidAfter: null }, [sidDe(deconnectee) as string]);
    expect(await isSessionRevoked(r, deconnectee)).toBe(true);
    expect(await isSessionRevoked(r, autre)).toBe(false);
  });

  it('même une session d\'emprunt déconnectée tombe', async () => {
    const e = { uid: 'u', authAt: T, impersonated: true, empruntId: 'e1' };
    expect(await isSessionRevoked(avec({ sessionsValidAfter: null }, [sidDe(e) as string]), e)).toBe(true);
  });

  it('revoquerSession inscrit le sid, rejouable, et purge les révocations périmées', async () => {
    const upsert = vi.fn(async () => ({}));
    const deleteMany = vi.fn(async () => ({ count: 0 }));
    const db = { sessionRevoquee: { upsert, deleteMany } } as never;
    const jeton = { uid: 'u', authAt: T, sid: 'aaaaaaaa-1111-4222-8333-444444444444' };
    expect(await revoquerSession(db, jeton)).toBe(true);
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { sid: jeton.sid }, update: {} }));
    expect(deleteMany).toHaveBeenCalled();
    expect(await revoquerSession(db, { authAt: T })).toBe(false);
  });
});
