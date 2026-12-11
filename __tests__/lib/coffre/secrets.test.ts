// @vitest-environment node
// Secrets du Hub (VER-284, décisions A, B, C) contre le Worker coffre-clients en processus : le Hub signe son jeton `hub`,
// le Worker le vérifie. Plateforme réservée au Hub ; genres ouverts par expression.
import { exportJWK } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { jetonHubPour, type PortsJeton } from '@/lib/coffre/jeton-coffre';
import { clientCoffreCloudflare } from '@/lib/coffre/magasin-cloudflare';
import { secretsHub } from '@/lib/coffre/secrets';
import { poser } from '@/lib/coffre/service';
import { gerer } from '@/workers/coffre-clients/src/gerer';

import { ISS, ORG, jeton, monde, nouvelleCle, type Cle, type Monde } from '../../coffre-clients/harnais';

const URL_WORKER = 'https://coffre.test';
const ANCIEN_ENV = { ...process.env };
let cle: Cle;
let m: Monde;

const jetons: PortsJeton = {
  espaces: { tenantVivant: async () => true, role: async () => 'owner' },
  comptes: { portees: async () => null },
};

function secrets() {
  const fetchWorker = (u: string, i?: RequestInit) => gerer(new Request(u, i), m.env, m.deps);
  return secretsHub({ clients: clientCoffreCloudflare(URL_WORKER, fetchWorker), jetons });
}

beforeAll(async () => {
  cle = await nouvelleCle();
  process.env.MCP_SIGNING_JWK = JSON.stringify({ ...(await exportJWK(cle.privee)), kid: cle.kid, alg: 'ES256', use: 'sig' });
  process.env.AUTH_URL = ISS;
});
afterAll(() => {
  process.env = ANCIEN_ENV;
});
beforeEach(() => {
  m = monde(cle);
});

describe('secrets du Hub : décision A (jeton hub)', () => {
  it('le Hub écrit puis relit le secret de l\'organisation, et le Worker ne le garde que chiffré', async () => {
    await secrets().ecrire(ORG, 'abo-test', 'abonnement-evenement', 'whsec_VALEUR_TEST_123');
    expect(await secrets().lire(ORG, 'abo-test')).toBe('whsec_VALEUR_TEST_123');
    const ligne = m.sql.prepare('SELECT scelle FROM secrets').get() as { scelle: string };
    expect(ligne.scelle).not.toContain('VALEUR_TEST');
    expect(ligne.scelle.startsWith('v3.')).toBe(true);
  });

  it('réécrire la même valeur est sans effet ; une autre valeur fait tourner le secret', async () => {
    await secrets().ecrire(ORG, 'abo-test', 'abonnement-evenement', 'premiere-valeur-1');
    await secrets().ecrire(ORG, 'abo-test', 'abonnement-evenement', 'premiere-valeur-1');
    expect((m.sql.prepare('SELECT COUNT(*) AS n FROM secrets').get() as { n: number }).n).toBe(1);
    await secrets().ecrire(ORG, 'abo-test', 'abonnement-evenement', 'seconde-valeur-2');
    expect(await secrets().lire(ORG, 'abo-test')).toBe('seconde-valeur-2');
  });

  it('un nom absent rend null, jamais une autre organisation', async () => {
    await secrets().ecrire(ORG, 'abo-test', 'abonnement-evenement', 'valeur-de-test-000');
    expect(await secrets().lire(ORG, 'absent')).toBeNull();
    const autre = await jeton(cle, { org: '22222222-2222-4222-8222-222222222222', scope: ['coffre:lecture'], sujet: 'hub' });
    const r = await gerer(new Request(`${URL_WORKER}/secrets/valeur?nom=abo-test`, { headers: { authorization: `Bearer ${autre}` } }), m.env, m.deps);
    expect(r.status).toBe(404);
  });

  it('le jeton hub n\'est émis que par le code serveur : il porte le sujet hub et l\'organisation', async () => {
    const t = await jetonHubPour(jetons, ORG, ['coffre:lecture']);
    const { decodeJwt } = await import('jose');
    expect(decodeJwt(t)).toMatchObject({ veridian_sujet: 'hub', veridian_org: ORG, aud: 'coffre' });
  });
});

describe('secrets de la plateforme : décision B', () => {
  it('le Hub range et relit un secret de la plateforme', async () => {
    await secrets().ecrire('plateforme', 'client-oidc-app', 'client-oidc', 'secret-oidc-de-test-99');
    expect(await secrets().lire('plateforme', 'client-oidc-app')).toBe('secret-oidc-de-test-99');
  });

  it('une personne, une app ou un compte de service ne lit jamais la plateforme (refus au Worker)', async () => {
    await secrets().ecrire('plateforme', 'client-oidc-app', 'client-oidc', 'secret-oidc-de-test-99');
    for (const opts of [
      { sujet: 'personne' as const, scope: ['coffre:lecture' as const] },
      { sujet: 'service' as const, scope: ['coffre:lecture' as const] },
      { sujet: 'service' as const, app: 'twenty', scope: ['coffre:lecture' as const] },
    ]) {
      const t = await jeton(cle, { org: 'plateforme', ...opts });
      const r = await gerer(new Request(`${URL_WORKER}/secrets/valeur?nom=client-oidc-app`, { headers: { authorization: `Bearer ${t}` } }), m.env, m.deps);
      expect(r.status).toBe(401);
      expect((await r.json()).erreur).toBe('organisation_reservee');
    }
  });
});

describe('genres ouverts : décision C', () => {
  it('un genre de forme valide est accepté, une forme invalide est refusée (Hub comme Worker)', async () => {
    const p = { clients: clientCoffreCloudflare(URL_WORKER, (u, i) => gerer(new Request(u, i), m.env, m.deps)), jetons };
    await expect(poser(p, { tenantId: ORG, hubUserId: 'x', nom: 'Client OIDC', genre: 'client-connecteur', valeur: 'valeur-genre-123' })).resolves.toBeDefined();
    await expect(poser(p, { tenantId: ORG, hubUserId: 'x', nom: 'Mauvais', genre: 'Pas Bon!', valeur: 'valeur-genre-456' })).rejects.toMatchObject({ raison: 'genre_invalide' });
  });

  it('le Worker refuse un genre de mauvaise forme', async () => {
    const t = await jeton(cle, { scope: ['coffre:ecriture'], sujet: 'hub' });
    const r = await gerer(new Request(`${URL_WORKER}/secrets`, { method: 'POST', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' }, body: JSON.stringify({ nom: 'Un nom', genre: 'Mauvais Genre', valeur: 'valeur-genre-789' }) }), m.env, m.deps);
    expect(r.status).toBe(400);
  });
});
