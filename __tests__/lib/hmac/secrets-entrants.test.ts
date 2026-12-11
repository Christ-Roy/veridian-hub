/**
 * Renouvellement du secret Hub ↔ app sans coupure (VER-251, 11/12). Le 11/12, le secret de Prospection ne vivait que
 * sous son ancien nom (`PROSPECTION_TENANT_API_SECRET`) : la délégation l'acceptait, mais discovery, billing-state,
 * send-as-user et les appels aux fournisseurs répondaient 503. Tous les vérificateurs d'entrée lisent désormais la
 * même liste : courant, second (32 caractères au moins), ancien nom.
 */
import { createHmac } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { verifyBillingStateHmac } from '@/lib/billing/billing-state-hmac';
import { buildCanonicalGetString, verifyDiscoveryHmac } from '@/lib/discovery/hmac';
import { verifierAppelSigne } from '@/lib/fournisseurs/appel-signe';
import { secretsEntrants, signatureHexValide } from '@/lib/hmac/secrets-entrants';
import { verifySendAsUserHmac } from '@/lib/mail/send-as-user-hmac';
import { appSignataire } from '@/lib/mcp/connexions-apps';

const ANCIEN = 'prospection-ancien-28-carac'; // court, comme celui de la prod
const NEUF = 'a'.repeat(32) + 'b'.repeat(32);
const AUTRE = 'c'.repeat(64);
const hex = (secret: string, message: string) => createHmac('sha256', secret).update(message).digest('hex');

describe('secretsEntrants', () => {
  it('courant, second et ancien nom, sans doublon ni vide', () => {
    const env = { PROSPECTION_HUB_API_SECRET: NEUF, PROSPECTION_HUB_API_SECRET_SECOND: AUTRE, PROSPECTION_TENANT_API_SECRET: ANCIEN };
    expect(secretsEntrants('PROSPECTION_HUB_API_SECRET', env)).toEqual([NEUF, AUTRE, ANCIEN]);
    expect(secretsEntrants('PROSPECTION_HUB_API_SECRET', { PROSPECTION_TENANT_API_SECRET: ANCIEN })).toEqual([ANCIEN]);
    expect(secretsEntrants('NOTIFUSE_HUB_API_SECRET', { NOTIFUSE_HUB_API_SECRET: '  ' })).toEqual([]);
  });

  it('un second de moins de 32 caractères ne valide rien', () => {
    expect(secretsEntrants('CRM_HUB_API_SECRET', { CRM_HUB_API_SECRET: NEUF, CRM_HUB_API_SECRET_SECOND: 'court' })).toEqual([NEUF]);
  });

  it('signatureHexValide : un des secrets suffit, un autre secret ou un format faux non', () => {
    expect(signatureHexValide(hex(ANCIEN, 'm'), 'm', [NEUF, ANCIEN])).toBe(true);
    expect(signatureHexValide(hex(AUTRE, 'm'), 'm', [NEUF, ANCIEN])).toBe(false);
    expect(signatureHexValide('zz', 'm', [NEUF])).toBe(false);
    expect(signatureHexValide(hex(NEUF, 'm'), 'm', [])).toBe(false);
  });
});

/** Les trois phases de la bascule, côté Hub : avant, pendant (neuf + ancien), après (neuf seul). */
const AVANT = { PROSPECTION_API_URL: 'https://p', PROSPECTION_TENANT_API_SECRET: ANCIEN } as NodeJS.ProcessEnv;
const PENDANT = { ...AVANT, PROSPECTION_HUB_API_SECRET: NEUF } as NodeJS.ProcessEnv;
const APRES = { PROSPECTION_API_URL: 'https://p', PROSPECTION_HUB_API_SECRET: NEUF } as NodeJS.ProcessEnv;
const NOW = Date.now();

function entetes(secret: string, message: string, extra: Record<string, string> = {}) {
  return new Headers({ 'x-veridian-app': 'prospection', 'x-veridian-timestamp': String(NOW), 'x-veridian-hub-signature': hex(secret, message), ...extra });
}

describe.each([
  ['billing-state', (env: NodeJS.ProcessEnv, s: string) => verifyBillingStateHmac(entetes(s, `${NOW}.`), '', { envOverride: env, nowMs: NOW }).ok],
  ['send-as-user', (env: NodeJS.ProcessEnv, s: string) => verifySendAsUserHmac(entetes(s, `${NOW}.{}`), '{}', { envOverride: env, nowMs: NOW }).ok],
  ['appels aux fournisseurs', (env: NodeJS.ProcessEnv, s: string) => verifierAppelSigne(entetes(s, `${NOW}.{}`), '{}', env, NOW).ok],
  ['connexions MCP', (env: NodeJS.ProcessEnv, s: string) => appSignataire(entetes(s, `${NOW}.`), env, NOW) === 'prospection'],
  ['discovery', (env: NodeJS.ProcessEnv, s: string) => {
    const url = new URL('https://app.veridian.site/api/users/by-email?email=a%40b.c');
    const canon = buildCanonicalGetString('GET', url.pathname, url.searchParams, String(NOW));
    return verifyDiscoveryHmac(entetes(s, canon), 'GET', url, { envOverride: env, nowMs: NOW }).ok;
  }],
])('%s : Prospection pendant le renouvellement', (_nom, accepte) => {
  it('avant : l\'ancien secret, sous son seul ancien nom, est accepté', () => {
    expect(accepte(AVANT, ANCIEN)).toBe(true);
  });
  it('pendant : l\'ancien et le neuf sont acceptés, un autre non', () => {
    expect(accepte(PENDANT, ANCIEN)).toBe(true);
    expect(accepte(PENDANT, NEUF)).toBe(true);
    expect(accepte(PENDANT, AUTRE)).toBe(false);
  });
  it('après : l\'ancien est refusé', () => {
    expect(accepte(APRES, NEUF)).toBe(true);
    expect(accepte(APRES, ANCIEN)).toBe(false);
  });
});
