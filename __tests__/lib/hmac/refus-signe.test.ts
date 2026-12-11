/**
 * Un refus d'appel signé ne reste jamais muet (parente, 11/12 : Prospection prenait 401 sur sa découverte depuis des semaines,
 * sans un mot). Chaque refus laisse `[signe][refus]` avec l'app ; une série émet UNE alerte par app et par tranche de 15 min.
 */
import { createHmac } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const comptes = new Map<string, number>();
vi.mock('@/lib/auth/compteurs', () => ({
  compterFenetre: vi.fn(async (_l: string, cle: string) => {
    const n = (comptes.get(cle) ?? 0) + 1;
    comptes.set(cle, n);
    return { compte: n, resetAt: 0 };
  }),
}));
const alertes: Array<{ evenement: string; detail?: Record<string, unknown> }> = [];
vi.mock('@/lib/notifications/alerte', () => ({ emettreAlerte: vi.fn((a: { evenement: string }) => alertes.push(a)) }));

import { verifyBillingStateHmac } from '@/lib/billing/billing-state-hmac';
import { nomApp, SEUIL_REFUS, signalerRefusSigne, TRANCHE_REFUS_MS } from '@/lib/hmac/refus-signe';

const NOW = 1_797_000_000_000;
const ENV = { NOTIFUSE_HUB_API_SECRET: 'n'.repeat(64) } as NodeJS.ProcessEnv;
const entetes = (secret: string) => new Headers({
  'x-veridian-app': 'notifuse', 'x-veridian-timestamp': String(NOW),
  'x-veridian-hub-signature': createHmac('sha256', secret).update(`${NOW}.`).digest('hex'),
});
const attendre = () => new Promise((r) => setTimeout(r, 0));
/** Les lignes `[signe][refus]` seules : d'autres modules écrivent aussi des avertissements. */
const traces = () => warn.mock.calls.filter((c) => String(c[0]).includes('[signe][refus]')).length;

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => { comptes.clear(); alertes.length = 0; warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => warn.mockRestore());

describe('signalerRefusSigne', () => {
  it('trace chaque refus et n\'alerte qu\'une fois, au seuil, par app et par tranche', async () => {
    for (let i = 0; i < SEUIL_REFUS + 5; i++) await signalerRefusSigne('prospection', 'discovery', 'invalid signature', 401, NOW);
    expect(traces()).toBe(SEUIL_REFUS + 5);
    expect(alertes).toHaveLength(1);
    expect(alertes[0]).toMatchObject({ evenement: 'signature.refus_en_serie', detail: { app: 'prospection', verificateur: 'discovery' } });
    // Tranche suivante : nouveau compte, une nouvelle alerte possible.
    for (let i = 0; i < SEUIL_REFUS; i++) await signalerRefusSigne('prospection', 'discovery', 'invalid signature', 401, NOW + TRANCHE_REFUS_MS);
    expect(alertes).toHaveLength(2);
  });

  it('une app ne déclenche pas l\'alerte d\'une autre ; l\'en-tête est borné', async () => {
    for (let i = 0; i < SEUIL_REFUS - 1; i++) await signalerRefusSigne('crm', 'delegation', 'invalid_signature', 401, NOW);
    for (let i = 0; i < SEUIL_REFUS - 1; i++) await signalerRefusSigne('academy', 'delegation', 'invalid_signature', 401, NOW);
    expect(alertes).toHaveLength(0);
    expect(nomApp('Prospection')).toBe('prospection');
    expect(nomApp('<script>')).toBe('inconnue');
    expect(nomApp(null)).toBe('inconnue');
  });
});

describe('un vérificateur réel signale ses refus', () => {
  it('billing-state : dix signatures fausses de Notifuse donnent une alerte, une bonne n\'en ajoute pas', async () => {
    for (let i = 0; i < SEUIL_REFUS; i++) expect(verifyBillingStateHmac(entetes('faux'.repeat(16)), '', { envOverride: ENV, nowMs: NOW }).ok).toBe(false);
    await attendre();
    expect(alertes).toHaveLength(1);
    expect(alertes[0].detail).toMatchObject({ app: 'notifuse', verificateur: 'billing-state', statut: 401 });
    expect(verifyBillingStateHmac(entetes('n'.repeat(64)), '', { envOverride: ENV, nowMs: NOW }).ok).toBe(true);
    await attendre();
    expect(traces()).toBe(SEUIL_REFUS);
  });
});
