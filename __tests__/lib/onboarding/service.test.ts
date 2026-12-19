import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';

import { comparerMotDePasse } from '@/lib/auth/mot-de-passe-hash';

import {
  activateOnboarding,
  createOnboardingInvitation,
  getOnboardingInviteByToken,
  getUserOnboardingRecord,
  renouvelerLienActivation,
  saveOnboardingQualification,
} from '@/lib/onboarding/service';
import {
  hashOnboardingToken,
  onboardingIdentifier,
} from '@/lib/onboarding/tokens';

const sendMailMock = vi.fn(async () => undefined);
const provisionNotifuseMock = vi.fn(async () => ({ success: true, workspaceId: 'nf_1' }));
const provisionProspectionMock = vi.fn(async () => ({ success: true, tenantId: 'pr_1' }));

vi.mock('@/lib/email/send', () => ({
  sendMail: (...args: unknown[]) => sendMailMock(...args),
}));

vi.mock('@/utils/helpers', () => ({
  getURL: () => 'https://app.veridian.site',
}));

vi.mock('@/utils/tenants/provision', () => ({
  provisionNotifuseTenant: (...args: unknown[]) => provisionNotifuseMock(...args),
  provisionProspectionTenant: (...args: unknown[]) => provisionProspectionMock(...args),
}));

type UserRow = {
  id: string;
  email: string;
  name: string | null;
  supabaseUserId: string | null;
  accounts: Array<{ id: string; provider: string; access_token?: string | null }>;
  emailVerified?: Date | null;
  onboarding?: { userId: string; metadata: unknown; activatedAt: Date | null; completedAt?: Date | null } | null;
};

function makeFakePrisma() {
  const users = new Map<string, UserRow>();
  const tokens = new Map<string, { identifier: string; token: string; expires: Date }>();
  const onboarding = new Map<string, any>();
  const accountCreates: any[] = [];
  const accountUpdates: any[] = [];

  const fake = {
    user: {
      update: vi.fn(async () => ({})),
      findUnique: vi.fn(async ({ where }: any) => {
        const user =
          (where.email ? Array.from(users.values()).find((u) => u.email === where.email) : null) ??
          (where.id ? users.get(where.id) : null) ??
          null;
        if (!user) return null;
        return {
          ...user,
          onboarding: onboarding.get(user.id) ?? user.onboarding ?? null,
        };
      }),
    },
    verificationToken: {
      deleteMany: vi.fn(async ({ where }: any) => {
        let count = 0;
        for (const [key, value] of Array.from(tokens)) {
          if (!where.identifier || value.identifier === where.identifier) {
            tokens.delete(key);
            count++;
          }
        }
        return { count };
      }),
      create: vi.fn(async ({ data }: any) => {
        tokens.set(data.token, data);
        return data;
      }),
      findUnique: vi.fn(async ({ where }: any) => tokens.get(where.token) ?? null),
      delete: vi.fn(async ({ where }: any) => {
        const row = tokens.get(where.token);
        tokens.delete(where.token);
        return row;
      }),
    },
    userOnboarding: {
      findUnique: vi.fn(async ({ where }: any) => onboarding.get(where.userId) ?? null),
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const current = onboarding.get(where.userId);
        const next = current
          ? { ...current, ...update, userId: where.userId }
          : { ...create, userId: create.userId ?? where.userId };
        onboarding.set(where.userId, next);
        return next;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const current = onboarding.get(where.userId) ?? { userId: where.userId };
        const next = { ...current, ...data };
        onboarding.set(where.userId, next);
        return next;
      }),
    },
    account: {
      create: vi.fn(async ({ data }: any) => {
        accountCreates.push(data);
        const user = users.get(data.userId)!;
        user.accounts.push({ id: `acc_${accountCreates.length}`, ...data });
        return data;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        accountUpdates.push({ where, data });
        for (const user of users.values()) {
          const account = user.accounts.find((a) => a.id === where.id);
          if (account) Object.assign(account, data);
        }
        return data;
      }),
    },
    // Espace du compte (tenant_members, 16/12) : aucun espace par défaut dans ces tests.
    tenant: { findFirst: vi.fn(async () => null) },
    tenantMember: { findFirst: vi.fn(async () => null), count: vi.fn(async () => 0) },
    organisation: { findUnique: vi.fn(async () => null) },
    $transaction: vi.fn(async (arg: any) => {
      if (typeof arg === 'function') return arg(fake);
      return Promise.all(arg);
    }),
    __users: users,
    __tokens: tokens,
    __onboarding: onboarding,
    __accountCreates: accountCreates,
    __accountUpdates: accountUpdates,
  };
  return fake as unknown as PrismaClient & typeof fake;
}

describe('onboarding service', () => {
  let prisma: ReturnType<typeof makeFakePrisma>;

  beforeEach(() => {
    vi.clearAllMocks();
    prisma = makeFakePrisma();
    prisma.__users.set('u_1', {
      id: 'u_1',
      email: 'client@example.com',
      name: 'Client Test',
      supabaseUserId: '11111111-1111-4111-8111-111111111111',
      accounts: [],
    });
  });

  it('VER-279 : sans liste d\'apps, un compte provisionné est invité sur toutes les apps ; un autre, sur le Hub seul', async () => {
    (prisma as any).tenant = { findFirst: vi.fn(async () => ({ metadata: { plan_offert: 'provisionne_max' } })) };
    const max = await createOnboardingInvitation(prisma, { email: 'client@example.com', actor: 'token:ADMIN_SECRET', sendEmail: false });
    expect(max.apps).toEqual(['hub', 'notifuse', 'prospection', 'analytics', 'crm']);
    (prisma as any).tenant = { findFirst: vi.fn(async () => ({ metadata: {} })) };
    const curieux = await createOnboardingInvitation(prisma, { email: 'client@example.com', actor: 'token:ADMIN_SECRET', sendEmail: false });
    expect(curieux.apps).toEqual(['hub']);
    // Une liste demandée l'emporte toujours.
    (prisma as any).tenant = { findFirst: vi.fn(async () => ({ metadata: { plan_offert: 'provisionne_max' } })) };
    expect((await createOnboardingInvitation(prisma, { email: 'client@example.com', apps: ['crm'], actor: 'a', sendEmail: false })).apps).toEqual(['crm']);
  });

  it('génère un lien durable en stockant uniquement le hash du token brut', async () => {
    const result = await createOnboardingInvitation(prisma, {
      email: 'CLIENT@example.com',
      apps: ['notifuse', 'prospection'],
      actor: 'admin:robert@veridian.site',
      sendEmail: true,
    });

    const rawToken = result.inviteUrl.split('/onboard/')[1];
    expect(rawToken).toBeTruthy();
    expect(prisma.__tokens.size).toBe(1);
    const stored = Array.from(prisma.__tokens.values())[0];
    expect(stored.identifier).toBe(onboardingIdentifier('u_1'));
    expect(stored.token).toBe(hashOnboardingToken(rawToken));
    expect(stored.token).not.toBe(rawToken);
    // CASA 1.1.2 : 48 h au plus, pas 14 jours.
    expect(stored.expires.getTime()).toBeGreaterThan(Date.now() + 47 * 60 * 60 * 1000);
    expect(stored.expires.getTime()).toBeLessThanOrEqual(Date.now() + 48 * 60 * 60 * 1000);
    expect(sendMailMock).toHaveBeenCalledTimes(1);
    expect(prisma.__onboarding.get('u_1').metadata.apps).toEqual(['notifuse', 'prospection']);
  });

  it('consomme le token une seule fois et crée le compte credentials bcrypt', async () => {
    const invite = await createOnboardingInvitation(prisma, {
      email: 'client@example.com',
      apps: ['notifuse', 'prospection'],
      actor: 'admin:robert@veridian.site',
      sendEmail: false,
    });
    const rawToken = invite.inviteUrl.split('/onboard/')[1];

    const result = await activateOnboarding(prisma, {
      token: rawToken,
      password: 'Motdepasse10',
    });

    expect(result.email).toBe('client@example.com');
    expect(prisma.__tokens.size).toBe(0);
    expect(prisma.__accountCreates).toHaveLength(1);
    const created = prisma.__accountCreates[0];
    expect(created.provider).toBe('credentials');
    expect(created.access_token).not.toBe('Motdepasse10');
    await expect(comparerMotDePasse('Motdepasse10', created.access_token)).resolves.toMatchObject({ valide: true });
    expect(prisma.__onboarding.get('u_1').activatedAt).toBeInstanceOf(Date);
    expect(provisionNotifuseMock).toHaveBeenCalledTimes(1);
    expect(provisionProspectionMock).toHaveBeenCalledTimes(1);

    await expect(
      activateOnboarding(prisma, { token: rawToken, password: 'Motdepasse10' }),
    ).rejects.toMatchObject({ code: 'invalid' });
  });

  it('ne mute pas le mot de passe si le token a été claimé par une requête concurrente', async () => {
    const invite = await createOnboardingInvitation(prisma, {
      email: 'client@example.com',
      apps: ['notifuse'],
      actor: 'admin:robert@veridian.site',
      sendEmail: false,
    });
    const rawToken = invite.inviteUrl.split('/onboard/')[1];

    // Simule la course : findUnique voit encore le token, mais le deleteMany
    // atomique dans la transaction ne claim rien car une autre requête l'a
    // supprimé juste avant.
    vi.mocked(prisma.verificationToken.deleteMany).mockResolvedValueOnce({ count: 0 });

    await expect(
      activateOnboarding(prisma, { token: rawToken, password: 'Motdepasse10' }),
    ).rejects.toMatchObject({ code: 'activated' });

    expect(prisma.__accountCreates).toHaveLength(0);
    expect(prisma.__accountUpdates).toHaveLength(0);
    expect(provisionNotifuseMock).not.toHaveBeenCalled();
  });

  it('sauvegarde la qualification dans user_onboarding.metadata et marque completedAt', async () => {
    const record = await saveOnboardingQualification(prisma, {
      userId: 'u_1',
      qualification: { business: 'agence', goals: ['prospection'] },
      etapeCourante: 'recapitulatif',
      completed: true,
    });

    const row = prisma.__onboarding.get('u_1');
    expect(row.metadata.qualification).toEqual({
      business: 'agence',
      goals: ['prospection'],
    });
    expect(row.metadata.etapeCourante).toBe('recapitulatif');
    expect(row.completedAt).toBeInstanceOf(Date);
    expect(record.userId).toBe('u_1');
    expect(record.completedAt).toBe(row.completedAt.toISOString());
    expect(record.metadata?.qualification).toEqual(row.metadata.qualification);
  });

  it('résout une invitation publique depuis le token brut sans exposer le hash', async () => {
    const invite = await createOnboardingInvitation(prisma, {
      email: 'client@example.com',
      apps: ['hub', 'analytics', 'unknown'],
      actor: 'admin:robert@veridian.site',
      invitedBy: 'Robert',
      sendEmail: false,
    });
    const rawToken = invite.inviteUrl.split('/onboard/')[1];

    const lookup = await getOnboardingInviteByToken(prisma, rawToken);

    expect(lookup).toMatchObject({
      ok: true,
      userId: 'u_1',
      invite: {
        email: 'client@example.com',
        workspaceName: 'Votre espace Veridian',
        invitedBy: 'Robert',
      },
    });
    if (lookup.ok) {
      expect(lookup.invite.apps.map((app) => app.id)).toEqual(['hub', 'analytics']);
      expect(JSON.stringify(lookup.invite)).not.toContain(hashOnboardingToken(rawToken));
    }
  });

  it('signale expired et garde la trace, pour que la personne demande le suivant', async () => {
    const token = 'expired-token';
    const tokenHash = hashOnboardingToken(token);
    prisma.__tokens.set(tokenHash, {
      identifier: onboardingIdentifier('u_1'),
      token: tokenHash,
      expires: new Date(Date.now() - 1000),
    });

    await expect(getOnboardingInviteByToken(prisma, token)).resolves.toEqual({
      ok: false,
      code: 'expired',
    });
    expect(prisma.__tokens.size).toBe(1);
    await expect(activateOnboarding(prisma, { token, password: 'Motdepasse10' })).rejects.toMatchObject({ code: 'expired' });
    expect([prisma.__tokens.size, prisma.__accountCreates.length]).toEqual([1, 0]);
  });

  describe('renouveler un lien expiré (VER-104)', () => {
    const poser = (token: string, ms: number) => prisma.__tokens.set(hashOnboardingToken(token), { identifier: onboardingIdentifier('u_1'), token: hashOnboardingToken(token), expires: new Date(Date.now() + ms) });
    it('part à l\'adresse du compte, avec les apps d\'origine, et l\'ancien ne vaut plus rien', async () => {
      poser('vieux', -1000);
      prisma.__onboarding.set('u_1', { userId: 'u_1', metadata: { apps: ['crm'], invitedBy: 'ACME' } });
      expect(await renouvelerLienActivation(prisma, 'vieux')).toEqual({ issue: 'envoye', userId: 'u_1' });
      expect(sendMailMock).toHaveBeenCalledTimes(1);
      expect((sendMailMock.mock.calls[0] as unknown[])[0]).toMatchObject({ to: 'client@example.com' });
      expect(prisma.__onboarding.get('u_1').metadata).toMatchObject({ apps: ['crm'], invitedBy: 'ACME', invitationActor: 'system:lien-expire' });
      expect(prisma.__tokens.has(hashOnboardingToken('vieux'))).toBe(false);
      expect((await renouvelerLienActivation(prisma, 'vieux')).issue).toBe('invalide');
    });
    it('un lien encore bon, un compte actif, un inconnu : aucun mail', async () => {
      poser('bon', 60_000);
      expect((await renouvelerLienActivation(prisma, 'bon')).issue).toBe('encore_valable');
      expect((await renouvelerLienActivation(prisma, 'jamais-vu')).issue).toBe('invalide');
      poser('tard', -1000);
      prisma.__onboarding.set('u_1', { userId: 'u_1', activatedAt: new Date() });
      expect((await renouvelerLienActivation(prisma, 'tard')).issue).toBe('actif');
      expect(sendMailMock).not.toHaveBeenCalled();
    });
    it('une durée choisie est respectée', async () => {
      const r = await createOnboardingInvitation(prisma, { email: 'client@example.com', actor: 'admin:t', sendEmail: false, validiteMinutes: 1 });
      expect(r.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(60_000);
    });
    it('un lien dure 48 h au plus, même sans durée choisie ni avec une durée plus longue demandée (CASA 1.1.2)', async () => {
      const deuxJours = 48 * 60 * 60 * 1000;
      const defaut = await createOnboardingInvitation(prisma, { email: 'client@example.com', actor: 'admin:t', sendEmail: false });
      expect(defaut.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(deuxJours);
      const long = await createOnboardingInvitation(prisma, { email: 'client@example.com', actor: 'admin:t', sendEmail: false, validiteMinutes: 20_160 });
      expect(long.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(deuxJours);
    });
  });

  it('renvoie activated si le user a un mot de passe sur une adresse prouvée', async () => {
    const token = 'already-activated-token';
    const tokenHash = hashOnboardingToken(token);
    prisma.__tokens.set(tokenHash, {
      identifier: onboardingIdentifier('u_1'),
      token: tokenHash,
      expires: new Date(Date.now() + 60_000),
    });
    prisma.__users.get('u_1')!.emailVerified = new Date();
    prisma.__users.get('u_1')!.accounts.push({
      id: 'acc_credentials',
      provider: 'credentials',
    });

    await expect(getOnboardingInviteByToken(prisma, token)).resolves.toEqual({
      ok: false,
      code: 'activated',
    });
  });

  // Recette du 26/11 : inscrit à l'écran, adresse jamais confirmée ; `hub invite` lui rendait « lien déjà utilisé ». Le lien prouve l'adresse.
  it('un mot de passe posé SANS preuve d\'adresse ne ferme pas le lien : il reste utilisable', async () => {
    const token = 'inscrit-non-prouve-token';
    const tokenHash = hashOnboardingToken(token);
    prisma.__tokens.set(tokenHash, {
      identifier: onboardingIdentifier('u_1'),
      token: tokenHash,
      expires: new Date(Date.now() + 60_000),
    });
    prisma.__users.get('u_1')!.emailVerified = null;
    prisma.__users.get('u_1')!.accounts.push({ id: 'acc_credentials', provider: 'credentials' });

    await expect(getOnboardingInviteByToken(prisma, token)).resolves.toMatchObject({ ok: true, userId: 'u_1' });
  });

  it('met à jour un compte credentials existant au lieu d’en créer un second', async () => {
    prisma.__users.get('u_1')!.accounts.push({
      id: 'acc_existing',
      provider: 'credentials',
      access_token: 'old-hash',
    });
    const invite = await createOnboardingInvitation(prisma, {
      email: 'client@example.com',
      apps: ['hub'],
      actor: 'admin:robert@veridian.site',
      sendEmail: false,
    });

    await activateOnboarding(prisma, {
      token: invite.inviteUrl.split('/onboard/')[1],
      password: 'NouveauMotdepasse10',
    });

    expect(prisma.__accountCreates).toHaveLength(0);
    expect(prisma.__accountUpdates).toHaveLength(1);
    expect(prisma.__accountUpdates[0].where).toEqual({ id: 'acc_existing' });
    await expect(
      comparerMotDePasse('NouveauMotdepasse10', prisma.__accountUpdates[0].data.access_token).then((r) => r.valide),
    ).resolves.toBe(true);
  });

  it('sérialise getUserOnboardingRecord avec dates ISO et metadata objet', async () => {
    const completedAt = new Date('2026-08-17T12:00:00.000Z');
    prisma.__onboarding.set('u_1', {
      userId: 'u_1',
      invitedAt: null,
      activatedAt: completedAt,
      firstAppStartedAt: null,
      memberInvitedAt: null,
      workspaceRenamedAt: null,
      completedAt,
      metadata: { qualification: { prospection: 'explorer' } },
    });

    await expect(getUserOnboardingRecord(prisma, 'u_1')).resolves.toEqual({
      userId: 'u_1',
      invitedAt: null,
      activatedAt: '2026-08-17T12:00:00.000Z',
      firstAppStartedAt: null,
      memberInvitedAt: null,
      workspaceRenamedAt: null,
      completedAt: '2026-08-17T12:00:00.000Z',
      metadata: { qualification: { prospection: 'explorer' } },
    });
  });
});
