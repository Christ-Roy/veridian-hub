/**
 * Event `createUser` Auth.js v5 — patch le user fraîchement créé par le
 * PrismaAdapter avec :
 *   1. un `supabaseUserId` UUID v4 (régression 2026-05-21 OAuth sans pont
 *      vers `tenants.user_id` / `subscriptions.user_id`)
 *
 * CONTEXTE supabaseUserId : le flow signup Credentials
 * (`app/api/auth/signup/route.ts`) génère un `randomUUID()` et set
 * `supabaseUserId = userUuid` pour servir de pont vers `tenants.user_id` /
 * `subscriptions.user_id` (colonnes UUID).
 *
 * Le PrismaAdapter d'Auth.js, lui, ne sait rien de cette colonne et crée le
 * user OAuth avec `supabaseUserId = NULL`. Tout helper appelant `userUuid(user)`
 * throw alors → Dashboard Layout en panne, provisioning impossible.
 *
 *
 * Ce module factorise la logique en pure function injectable pour la tester
 * unitairement sans monter une instance NextAuth.
 *
 * Contrat de retour Auth.js v5 events : Promise<void>. Les erreurs doivent
 * être loggées mais ne pas throw (sinon casse la session).
 *
 * (qui est plus critique : sans lui le Dashboard crashe).
 */

import { randomUUID } from 'crypto';
import type { PrismaClient } from '@prisma/client';
import { trackGoal, hubSessionId } from '@/lib/analytics/track-event';

type CreatedUser = {
  id?: string | null;
  email?: string | null;
  name?: string | null;
};

type TrackGoalFn = typeof trackGoal;

export type CreateUserEventDeps = {
  /** Prisma client minimal (mockable) */
  prisma: Pick<PrismaClient, 'user'> & PrismaClient;
  /** UUID factory injectable pour les tests déterministes */
  generateUuid?: () => string;
  /** Logger (mockable) — par défaut console */
  logger?: { error: (...args: unknown[]) => void; info?: (...args: unknown[]) => void };
  /** Émission de goal Analytics (mockable) — par défaut le module track-event */
  trackGoalFn?: TrackGoalFn;
};

export function createCreateUserEvent({
  prisma,
  generateUuid = randomUUID,
  logger = console,
  trackGoalFn = trackGoal,
}: CreateUserEventDeps) {
  return async function onCreateUser({ user }: { user: CreatedUser }): Promise<void> {
    if (!user.id) {
      logger.error('[auth-event:createUser] user.id missing — skipping supabaseUserId patch');
      return;
    }

    // ─── 1. Patch supabaseUserId (critique pour Dashboard) ──────────────
    try {
      const existing = await prisma.user.findUnique({
        where: { id: user.id },
        select: { supabaseUserId: true },
      });

      if (!existing?.supabaseUserId) {
        const supabaseUserId = generateUuid();
        await prisma.user.update({
          where: { id: user.id },
          data: { supabaseUserId },
        });

        logger.info?.(
          JSON.stringify({
            tag: '[auth-event:createUser]',
            level: 'info',
            message: 'patched OAuth user with supabaseUserId',
            userId: user.id,
            email: user.email,
            ts: new Date().toISOString(),
          }),
        );
      }
    } catch (err) {
      logger.error('[auth-event:createUser] failed to patch supabaseUserId', err);
    }

    // ─── 2. Tunnel de vente : goal `signup` vers Veridian Analytics ──────
    // Best-effort, fire-and-forget. user_id = email → le bridge fait l'union
    // slug↔email. L'event Auth.js `createUser` ne porte PAS le provider (c'est
    // l'adapter qui crée le user) → on le relit depuis l'Account créé par le
    // PrismaAdapter juste avant. Fallback `oauth` si introuvable. Aucune de ces
    // étapes ne doit jamais bloquer la session : tout est swallow.
    if (!user.email) {
      logger.error('[auth-event:createUser] user.email missing — skipping goal');
      return;
    }

    try {
      let provider = 'oauth';
      try {
        const account = await prisma.account.findFirst({
          where: { userId: user.id! },
          select: { provider: true },
          orderBy: { id: 'desc' },
        });
        if (account?.provider) provider = account.provider;
      } catch (accErr) {
        logger.error('[auth-event:createUser] failed to read provider for goal', accErr);
      }

      void trackGoalFn({
        userEmail: user.email,
        goal: 'signup',
        sessionId: hubSessionId(user.id!),
        properties: { provider },
      });
    } catch (err) {
      logger.error('[auth-event:createUser] failed to emit signup goal', err);
    }
  };
}
