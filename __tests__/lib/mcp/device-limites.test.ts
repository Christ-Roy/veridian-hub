/** Limites du device flow (consigne 11/12) : une décision refusée par la personne OU par l'IP ne lit même pas le code. */
import { describe, expect, it } from 'vitest';

import { attenteDecision, attenteDemande } from '@/lib/mcp/device-limites';

const autorise = { enforce: async () => ({ ok: true }) };
const refuse = (s: number) => ({ enforce: async () => ({ ok: false, retryAfterSeconds: s }) });

describe('décision sur /oauth/device', () => {
  it('passe quand personne et IP sont sous le plafond', async () => {
    expect(await attenteDecision({ hubUserId: 'u', ip: '1.2.3.4' }, { personne: autorise, ip: autorise })).toBeNull();
  });

  it('refusée quand la personne a dépassé son plafond, avec le délai', async () => {
    expect(await attenteDecision({ hubUserId: 'u', ip: '1.2.3.4' }, { personne: refuse(420), ip: autorise })).toBe(420);
  });

  it('refusée quand l\'IP a dépassé son plafond, même pour une personne neuve', async () => {
    expect(await attenteDecision({ hubUserId: 'u', ip: '1.2.3.4' }, { personne: autorise, ip: refuse(99) })).toBe(99);
  });
});

describe('demande d\'appareil', () => {
  it('refusée par IP quand le plafond est atteint', async () => {
    expect(await attenteDemande('1.2.3.4', { ip: refuse(300) })).toBe(300);
    expect(await attenteDemande('1.2.3.4', { ip: autorise })).toBeNull();
  });
});
