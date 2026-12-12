// @vitest-environment node
// Alerte de volume (VER-284) : le Hub n'accepte qu'une alerte signée, fraîche, de forme connue, et l'émet sans valeur.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ emettre: vi.fn() }));
vi.mock('@/lib/notifications/alerte', () => ({ emettreAlerte: (...a: unknown[]) => m.emettre(...a) }));

import { emettreAlerteCoffre, signerAlerte, verifierAlerte } from '@/lib/coffre/alerte';
import { signerCorps } from '@/workers/coffre-clients/src/alerte';

const SECRET = 'secret-alerte-de-test-0123456789abcdef';
const ORG = '11111111-1111-4111-8111-111111111111';
const maintenant = Date.parse('2026-12-11T20:00:00Z');
const corps = JSON.stringify({ evenement: 'coffre.lecture_anormale', org: ORG, heure: '2026-12-11T20', lectures: 501, seuil: 500 });

beforeEach(() => m.emettre.mockReset());

describe('alerte du coffre : réception côté Hub', () => {
  it('une alerte signée par le Worker, fraîche, est acceptée', async () => {
    const sig = await signerCorps(SECRET, maintenant, corps);
    const v = verifierAlerte({ corps, horodatage: String(maintenant), signature: sig, secret: SECRET, maintenant });
    expect(v).toMatchObject({ ok: true, charge: { org: ORG, lectures: 501, seuil: 500 } });
  });

  it('une signature fausse, un corps altéré ou un secret inconnu : refusés', () => {
    const sig = signerAlerte(SECRET, maintenant, corps);
    expect(verifierAlerte({ corps: corps.replace('501', '5'), horodatage: String(maintenant), signature: sig, secret: SECRET, maintenant })).toMatchObject({ ok: false, raison: 'signature_invalide', statut: 401 });
    expect(verifierAlerte({ corps, horodatage: String(maintenant), signature: signerAlerte('autre', maintenant, corps), secret: SECRET, maintenant })).toMatchObject({ ok: false, raison: 'signature_invalide' });
  });

  it('une alerte vieille de plus de 5 minutes est refusée (rejeu)', () => {
    const vieux = maintenant - 6 * 60_000;
    const sig = signerAlerte(SECRET, vieux, corps);
    expect(verifierAlerte({ corps, horodatage: String(vieux), signature: sig, secret: SECRET, maintenant })).toMatchObject({ ok: false, raison: 'derive', statut: 401 });
  });

  it('sans secret posé : 503, jamais une alerte acceptée à l\'aveugle', () => {
    expect(verifierAlerte({ corps, horodatage: String(maintenant), signature: 'ab', secret: '', maintenant })).toMatchObject({ ok: false, raison: 'secret_absent', statut: 503 });
  });

  it('une forme inconnue (autre événement, org non UUID) est refusée même signée', () => {
    const autre = JSON.stringify({ evenement: 'autre', org: ORG, heure: 'h', lectures: 1, seuil: 1 });
    const sig = signerAlerte(SECRET, maintenant, autre);
    expect(verifierAlerte({ corps: autre, horodatage: String(maintenant), signature: sig, secret: SECRET, maintenant })).toMatchObject({ ok: false, raison: 'corps_invalide' });
  });
});

describe('alerte du coffre : émission', () => {
  it('la ligne part en flux alerte, impact client, sans valeur ni adresse', () => {
    emettreAlerteCoffre({ org: ORG, heure: '2026-12-11T20', lectures: 501, seuil: 500 });
    expect(m.emettre).toHaveBeenCalledTimes(1);
    const e = m.emettre.mock.calls[0][0] as { gravite: string; evenement: string; impact: string; detail: Record<string, unknown> };
    expect(e.evenement).toBe('coffre.lecture_anormale');
    expect(e.impact).toBe('client');
    expect(e.gravite).toBe('erreur');
    expect(e.detail).toEqual({ tenant: ORG, heure: '2026-12-11T20', lectures: 501, seuil: 500 });
    expect(JSON.stringify(e)).not.toContain('@');
  });
});
