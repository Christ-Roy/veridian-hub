import { createHash, randomBytes } from 'node:crypto';

export const ONBOARDING_TOKEN_IDENTIFIER_PREFIX = 'onboard:';
/** CASA 1.1.2 : lien d'activation à courte durée de vie (24 h recommandé, 48 h au maximum). */
export const ONBOARDING_TOKEN_TTL_HOURS = 48;
export const ONBOARDING_TOKEN_TTL_MS = ONBOARDING_TOKEN_TTL_HOURS * 60 * 60 * 1000;
/** Durée demandée à l'invitation (en minutes) : jamais au-delà du plafond. */
export const ONBOARDING_TOKEN_TTL_MAX_MINUTES = ONBOARDING_TOKEN_TTL_HOURS * 60;

export function onboardingIdentifier(userId: string): string {
  return `${ONBOARDING_TOKEN_IDENTIFIER_PREFIX}${userId}`;
}

export function userIdFromOnboardingIdentifier(identifier: string): string | null {
  if (!identifier.startsWith(ONBOARDING_TOKEN_IDENTIFIER_PREFIX)) return null;
  const userId = identifier.slice(ONBOARDING_TOKEN_IDENTIFIER_PREFIX.length);
  return userId.length > 0 ? userId : null;
}

export function generateOnboardingToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashOnboardingToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
