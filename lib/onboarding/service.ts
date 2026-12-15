import bcrypt from 'bcryptjs';
import type { PrismaClient } from '@prisma/client';

import { sendMail } from '@/lib/email/send';
import { buildOnboardingInvitationEmail } from '@/lib/email/templates/onboarding-invitation';
import { provisionDefaultWorkspace } from '@/lib/workspace/provision';
import { APPS_INVITATION_PROVISIONNE, estProvisionneMax } from '@/lib/plans/provisionne';
import { provisionNotifuseTenant, provisionProspectionTenant } from '@/utils/tenants/provision';
import { provisionnerAnalytics } from '@/lib/analytics/provision';
import { getURL } from '@/utils/helpers';
import {
  generateOnboardingToken,
  hashOnboardingToken,
  onboardingIdentifier,
  ONBOARDING_TOKEN_TTL_MS,
  userIdFromOnboardingIdentifier,
} from './tokens';

export type OnboardingAppKey = 'hub' | 'notifuse' | 'prospection' | 'analytics' | 'cms' | 'crm' | 'academy';

export type PublicOnboardingInvite = {
  email: string;
  workspaceName: string;
  invitedBy: string;
  apps: Array<{ id: string; label: string; suffix: string; tagline: string }>;
  expiresAt: string;
};

export type OnboardingTokenLookup =
  | { ok: true; invite: PublicOnboardingInvite; userId: string; expiresAt: Date }
  | { ok: false; code: 'invalid' | 'expired' | 'activated' };

export type UserOnboardingRecord = {
  userId: string;
  invitedAt: string | null;
  activatedAt: string | null;
  firstAppStartedAt: string | null;
  memberInvitedAt: string | null;
  workspaceRenamedAt: string | null;
  completedAt: string | null;
  metadata: Record<string, unknown> | null;
};

const APP_DETAILS: Record<string, PublicOnboardingInvite['apps'][number]> = {
  hub: {
    id: 'hub',
    label: 'Hub',
    suffix: '.hub',
    tagline: 'Votre cockpit central pour les accès, la facturation et les outils.',
  },
  notifuse: {
    id: 'notifuse',
    label: 'Mail',
    suffix: '.mail',
    tagline: 'Emails transactionnels et campagnes, prêts à partir.',
  },
  prospection: {
    id: 'prospection',
    label: 'Prospection',
    suffix: '.sales',
    tagline: 'Recherche de prospects et séquences commerciales.',
  },
  analytics: {
    id: 'analytics',
    label: 'Analytics',
    suffix: '.data',
    tagline: 'Mesure et lecture claire de vos performances.',
  },
  cms: {
    id: 'cms',
    label: 'CMS',
    suffix: '.site',
    tagline: 'Contenus et pages pilotables sans développement.',
  },
  crm: {
    id: 'crm',
    label: 'CRM',
    suffix: '.crm',
    tagline: 'Suivi commercial et relation client.',
  },
  // 15/12 (Academy) : `hub invite --apps academy` refusait l'app. L'espace naît à la première ouverture, comme le CRM.
  academy: {
    id: 'academy',
    label: 'Academy',
    suffix: '.academy',
    tagline: 'Vos formations, vos parcours et vos attestations.',
  },
};

/** Seule liste des apps d'une invitation : la route d'administration la reprend, jamais une copie. */
export const ONBOARDING_APP_KEYS = [
  'hub',
  'notifuse',
  'prospection',
  'analytics',
  'cms',
  'crm',
  'academy',
] as const satisfies readonly OnboardingAppKey[];

function isOnboardingAppKey(value: string): value is OnboardingAppKey {
  return (ONBOARDING_APP_KEYS as readonly string[]).includes(value);
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function normalizeApps(apps: string[] | undefined | null): OnboardingAppKey[] {
  const raw = apps?.length ? apps : ['hub'];
  const valid = raw
    .map((app) => app.trim().toLowerCase())
    .filter(isOnboardingAppKey);
  const selected: OnboardingAppKey[] = valid.length ? valid : ['hub'];
  return Array.from(new Set<OnboardingAppKey>(selected));
}

function metadataObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function getMetadataApps(metadata: unknown): string[] {
  const apps = metadataObject(metadata).apps;
  if (!Array.isArray(apps)) return ['hub'];
  return apps.filter((app): app is string => typeof app === 'string');
}

function serializeOnboardingRecord(row: {
  userId: string;
  invitedAt: Date | null;
  activatedAt: Date | null;
  firstAppStartedAt: Date | null;
  memberInvitedAt: Date | null;
  workspaceRenamedAt: Date | null;
  completedAt: Date | null;
  metadata: unknown;
}): UserOnboardingRecord {
  return {
    userId: row.userId,
    invitedAt: row.invitedAt?.toISOString() ?? null,
    activatedAt: row.activatedAt?.toISOString() ?? null,
    firstAppStartedAt: row.firstAppStartedAt?.toISOString() ?? null,
    memberInvitedAt: row.memberInvitedAt?.toISOString() ?? null,
    workspaceRenamedAt: row.workspaceRenamedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    metadata: row.metadata ? metadataObject(row.metadata) : null,
  };
}

async function estCompteProvisionne(prisma: PrismaClient, hubUserId: string | null): Promise<boolean> {
  if (!hubUserId) return false;
  // Lecture ratée : l'invitation garde le Hub seul (comportement d'avant), jamais un refus d'inviter.
  const t = await Promise.resolve()
    .then(() => prisma.tenant.findFirst({ where: { userId: hubUserId, deletedAt: null }, orderBy: { createdAt: 'asc' }, select: { metadata: true } }))
    .catch(() => null);
  return estProvisionneMax(t?.metadata);
}

export async function createOnboardingInvitation(
  prisma: PrismaClient,
  input: {
    email: string;
    apps?: string[];
    actor: string;
    invitedBy?: string;
    sendEmail?: boolean;
    /** Durée du lien, en minutes (défaut : 14 jours). */
    validiteMinutes?: number;
  }
): Promise<{
  userId: string;
  email: string;
  inviteUrl: string;
  expiresAt: Date;
  apps: OnboardingAppKey[];
  emailSent: boolean;
}> {
  const email = normalizeEmail(input.email);
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, email: true, name: true, supabaseUserId: true },
  });

  if (!user) {
    throw Object.assign(new Error('User not found'), { code: 'user_not_found' });
  }
  // Compte provisionné (VER-279) : sans liste demandée, l'invitation ouvre toutes les apps, et l'activation les crée.
  const apps = normalizeApps(input.apps?.length ? input.apps : (await estCompteProvisionne(prisma, user.supabaseUserId)) ? [...APPS_INVITATION_PROVISIONNE] : undefined);

  const workspace = await provisionDefaultWorkspace(
    { userId: user.id, email: user.email, name: user.name },
    { prisma, actor: input.actor },
  );

  const token = generateOnboardingToken();
  const tokenHash = hashOnboardingToken(token);
  const expiresAt = new Date(Date.now() + (input.validiteMinutes ? input.validiteMinutes * 60_000 : ONBOARDING_TOKEN_TTL_MS));
  const identifier = onboardingIdentifier(user.id);
  const inviteUrl = `${getURL()}/onboard/${encodeURIComponent(token)}`;
  const invitedBy = input.invitedBy ?? input.actor.replace(/^admin:/, '');

  const existing = await prisma.userOnboarding.findUnique({
    where: { userId: user.id },
    select: { metadata: true },
  });
  const previousMetadata = metadataObject(existing?.metadata);

  await prisma.$transaction([
    prisma.verificationToken.deleteMany({ where: { identifier } }),
    prisma.verificationToken.create({
      data: { identifier, token: tokenHash, expires: expiresAt },
    }),
    prisma.userOnboarding.upsert({
      where: { userId: user.id },
      create: {
        userId: user.id,
        invitedAt: new Date(),
        metadata: {
          ...previousMetadata,
          apps,
          invitedBy,
          workspaceName: workspace.workspaceName,
          invitationExpiresAt: expiresAt.toISOString(),
          invitationRenewedAt: new Date().toISOString(),
          invitationActor: input.actor,
        } as never,
      },
      update: {
        invitedAt: new Date(),
        metadata: {
          ...previousMetadata,
          apps,
          invitedBy,
          workspaceName: workspace.workspaceName,
          invitationExpiresAt: expiresAt.toISOString(),
          invitationRenewedAt: new Date().toISOString(),
          invitationActor: input.actor,
        } as never,
      },
    }),
  ]);

  let emailSent = false;
  if (input.sendEmail !== false) {
    const emailPayload = buildOnboardingInvitationEmail({
      email: user.email,
      invitedBy,
      workspaceName: workspace.workspaceName,
      apps,
      inviteUrl,
      expiresAt,
    });
    await sendMail({ to: user.email, ...emailPayload });
    emailSent = true;
  }

  return { userId: user.id, email: user.email, inviteUrl, expiresAt, apps, emailSent };
}

export async function getOnboardingInviteByToken(
  prisma: PrismaClient,
  token: string,
): Promise<OnboardingTokenLookup> {
  const tokenHash = hashOnboardingToken(token);
  const record = await prisma.verificationToken.findUnique({
    where: { token: tokenHash },
  });
  if (!record) return { ok: false, code: 'invalid' };

  const userId = userIdFromOnboardingIdentifier(record.identifier);
  if (!userId) return { ok: false, code: 'invalid' };

  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      onboarding: true,
      accounts: { select: { provider: true } },
    },
  });
  if (!user) return { ok: false, code: 'invalid' };
  // Déjà actif : l'activation a eu lieu, ou un mot de passe existe sur une adresse PROUVÉE. Un mot de passe posé sans preuve (inscription à l'écran
  // jamais confirmée, ou adresse squattée) n'en fait pas un compte actif : le lien, remis à cette adresse, la prouve, et l'activation remplace ce mot
  // de passe et coupe ses sessions (activateOnboarding). Recette du 26/11 : `hub invite` répondait « lien déjà utilisé » à un inscrit non prouvé.
  const motDePasse = user.accounts.some((a) => a.provider === 'credentials');
  if (user.onboarding?.activatedAt || (motDePasse && user.emailVerified)) {
    return { ok: false, code: 'activated' };
  }
  // Expiré : il n'ouvre plus rien, mais il reste en base pour que la personne demande le suivant (renouvelerLienActivation).
  if (record.expires < new Date()) return { ok: false, code: 'expired' };

  const workspaceMember = await prisma.workspaceMember.findFirst({
    where: { userId, workspace: { deletedAt: null } },
    include: { workspace: { select: { name: true } } },
  });

  const metadata = metadataObject(user.onboarding?.metadata);
  const apps = getMetadataApps(metadata);
  const workspaceName =
    typeof metadata.workspaceName === 'string'
      ? metadata.workspaceName
      : workspaceMember?.workspace.name ?? `${user.email.split('@')[0]} workspace`;
  const invitedBy =
    typeof metadata.invitedBy === 'string' ? metadata.invitedBy : 'Veridian';

  return {
    ok: true,
    userId,
    expiresAt: record.expires,
    invite: {
      email: user.email,
      workspaceName,
      invitedBy,
      expiresAt: record.expires.toISOString(),
      apps: normalizeApps(apps).map((app) => APP_DETAILS[app]),
    },
  };
}

export type Renouvellement = 'envoye' | 'invalide' | 'actif' | 'encore_valable';

/**
 * Lien d'activation expiré : la personne qui le détient en demande un neuf (VER-104). Il part à l'adresse du COMPTE, jamais à une adresse reçue,
 * et jamais dans la réponse : l'ancien lien, seul, n'ouvre toujours rien. Un lien encore bon n'est pas remplacé.
 */
export async function renouvelerLienActivation(prisma: PrismaClient, token: string): Promise<{ issue: Renouvellement; userId?: string }> {
  const lu = await getOnboardingInviteByToken(prisma, token);
  if (lu.ok) return { issue: 'encore_valable' };
  if (lu.code === 'activated') return { issue: 'actif' };
  if (lu.code !== 'expired') return { issue: 'invalide' };
  const record = await prisma.verificationToken.findUnique({ where: { token: hashOnboardingToken(token) } });
  const userId = record && userIdFromOnboardingIdentifier(record.identifier);
  const user = userId ? await prisma.user.findUnique({ where: { id: userId }, include: { onboarding: true } }) : null;
  if (!user) return { issue: 'invalide' };
  const metadata = metadataObject(user.onboarding?.metadata);
  await createOnboardingInvitation(prisma, {
    email: user.email,
    apps: getMetadataApps(metadata),
    actor: 'system:lien-expire',
    invitedBy: typeof metadata.invitedBy === 'string' ? metadata.invitedBy : 'Veridian',
  });
  return { issue: 'envoye', userId: user.id };
}

export async function activateOnboarding(
  prisma: PrismaClient,
  input: { token: string; password: string },
): Promise<{
  email: string;
  userId: string;
  apps: string[];
  provisioning: Record<string, { success: boolean; error?: string }>;
}> {
  const tokenHash = hashOnboardingToken(input.token);
  const record = await prisma.verificationToken.findUnique({
    where: { token: tokenHash },
  });
  if (!record) {
    throw Object.assign(new Error('invalid'), { code: 'invalid' });
  }
  const userId = userIdFromOnboardingIdentifier(record.identifier);
  if (!userId) {
    throw Object.assign(new Error('invalid'), { code: 'invalid' });
  }
  if (record.expires < new Date()) {
    throw Object.assign(new Error('expired'), { code: 'expired' });
  }

  const passwordHash = await bcrypt.hash(input.password, 10);
  const now = new Date();

  const activation = await prisma.$transaction(async (tx) => {
    const claimed = await tx.verificationToken.deleteMany({
      where: {
        identifier: record.identifier,
        token: tokenHash,
        expires: { gt: now },
      },
    });
    if (claimed.count !== 1) {
      // Le token existait et n'était pas expiré lors du lookup juste avant.
      // S'il n'est plus claimable ici, une autre activation l'a consommé
      // entre-temps. Distinguer ce cas d'un token forgé permet au second
      // onglet de sortir vers la connexion au lieu de resoumettre en boucle.
      throw Object.assign(new Error('activated'), { code: 'activated' });
    }

    const user = await tx.user.findUnique({
      where: { id: userId },
      include: { accounts: true, onboarding: true },
    });
    if (!user) {
      throw Object.assign(new Error('User not found'), { code: 'user_not_found' });
    }

    const activatedUser = {
      id: user.id,
      email: user.email,
      name: user.name,
      supabaseUserId: user.supabaseUserId,
    };
    const metadata = metadataObject(user.onboarding?.metadata);
    const apps = normalizeApps(getMetadataApps(metadata));
    const credentials = user.accounts.find((a) => a.provider === 'credentials');

    // Le lien d'activation a été remis à cette adresse : c'est une preuve. Un mot de
    // passe posé avant cette preuve disparaît ci-dessous, ses sessions aussi.
    if (!user.emailVerified) {
      await tx.user.update({
        where: { id: user.id },
        data: {
          emailVerified: now,
          ...(credentials ? { sessionsValidAfter: now } : {}),
        },
      });
    }

    if (credentials) {
      await tx.account.update({
        where: { id: credentials.id },
        data: { access_token: passwordHash, providerAccountId: user.email },
      });
    } else {
      await tx.account.create({
        data: {
          userId: user.id,
          type: 'credentials',
          provider: 'credentials',
          providerAccountId: user.email,
          access_token: passwordHash,
        },
      });
    }

    await tx.userOnboarding.upsert({
      where: { userId: userId },
      create: {
        userId,
        invitedAt: now,
        activatedAt: now,
        metadata: {
          ...metadata,
          apps,
          activatedVia: 'onboarding-token',
          activatedAt: now.toISOString(),
        } as never,
      },
      update: {
        activatedAt: now,
        metadata: {
          ...metadata,
          apps,
          activatedVia: 'onboarding-token',
          activatedAt: now.toISOString(),
        } as never,
      },
    });

    return { user: activatedUser, apps, metadata };
  });

  await provisionDefaultWorkspace(
    {
      userId: activation.user.id,
      email: activation.user.email,
      name: activation.user.name,
    },
    { prisma, actor: 'system:onboarding-activation' },
  );

  const provisioning: Record<string, { success: boolean; error?: string }> = {};
  if (activation.user.supabaseUserId) {
    if (activation.apps.includes('notifuse')) {
      const result = await provisionNotifuseTenant(
        activation.user.email,
        activation.user.supabaseUserId,
      );
      provisioning.notifuse = { success: result.success, error: result.error };
    }
    if (activation.apps.includes('prospection')) {
      const result = await provisionProspectionTenant(
        activation.user.email,
        activation.user.supabaseUserId,
      );
      provisioning.prospection = { success: result.success, error: result.error };
    }
    // Analytics (VER-279) : l'organisation naît à l'activation, l'adresse vient d'être prouvée ; le CRM et Academy naissent à la
    // première ouverture (rebond). Meilleur effort : un refus se lit ici et dans reconcile.
    if (activation.apps.includes('analytics')) {
      const tenant = await prisma.tenant.findFirst({ where: { userId: activation.user.supabaseUserId, deletedAt: null }, orderBy: { createdAt: 'asc' }, select: { id: true } });
      const result = tenant
        ? await provisionnerAnalytics(prisma, { hubUserId: activation.user.supabaseUserId, email: activation.user.email, name: activation.user.name ?? null }, tenant.id).catch(
            (err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message.slice(0, 80) : 'erreur' }),
          )
        : ({ ok: false as const, error: 'tenant_absent' });
      provisioning.analytics = result.ok ? { success: true } : { success: false, error: ('attente' in result && result.attente) || ('error' in result ? result.error : 'inconnu') };
    }
  }

  await prisma.userOnboarding.update({
    where: { userId: activation.user.id },
    data: {
      firstAppStartedAt: Object.values(provisioning).some((p) => p.success) ? new Date() : undefined,
      metadata: {
        ...activation.metadata,
        apps: activation.apps,
        activatedVia: 'onboarding-token',
        activatedAt: now.toISOString(),
        provisioning,
      } as never,
    },
  });

  return {
    email: activation.user.email,
    userId: activation.user.id,
    apps: activation.apps,
    provisioning,
  };
}

export async function saveOnboardingQualification(
  prisma: PrismaClient,
  input: {
    userId: string;
    qualification: Record<string, unknown>;
    etapeCourante?: string;
    completed?: boolean;
  },
): Promise<UserOnboardingRecord> {
  const existing = await prisma.userOnboarding.findUnique({
    where: { userId: input.userId },
    select: { metadata: true, completedAt: true },
  });
  const metadata = metadataObject(existing?.metadata);
  const now = new Date();

  const row = await prisma.userOnboarding.upsert({
    where: { userId: input.userId },
    create: {
      userId: input.userId,
      completedAt: input.completed ? now : null,
      metadata: {
        ...metadata,
        qualification: input.qualification,
        ...(input.etapeCourante ? { etapeCourante: input.etapeCourante } : {}),
        qualificationUpdatedAt: now.toISOString(),
      } as never,
    },
    update: {
      completedAt: input.completed ? existing?.completedAt ?? now : undefined,
      metadata: {
        ...metadata,
        qualification: input.qualification,
        ...(input.etapeCourante ? { etapeCourante: input.etapeCourante } : {}),
        qualificationUpdatedAt: now.toISOString(),
      } as never,
    },
  });
  return serializeOnboardingRecord(row);
}

export async function getUserOnboardingRecord(
  prisma: PrismaClient,
  userId: string,
): Promise<UserOnboardingRecord | null> {
  const row = await prisma.userOnboarding.findUnique({ where: { userId } });
  return row ? serializeOnboardingRecord(row) : null;
}
