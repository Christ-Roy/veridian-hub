/**
 * Signature du contrat interne hub-oidc ↔ Next (docs/OIDC-FOURNISSEUR.md). Fermé par défaut : seule une signature exacte, fraîche, sur
 * CE corps, avec la clé dérivée d'AUTH_SECRET, passe. Un vecteur fixe tient la dérivation à l'octet : la tâche hub-oidc la recalcule.
 */
import { createHmac, hkdfSync } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { ENTETE_SIG, ENTETE_TS, signer, verifier } from '@/lib/oidc/signature';

const env = { AUTH_SECRET: 'secret-de-test-assez-long-pour-hkdf-0123456789' } as NodeJS.ProcessEnv;
const T = 1_764_400_000_000;
const corps = '{"client_id":"analytics-abc"}';
const entetes = (h: Record<string, string>) => new Headers(h);

describe('signature interne OIDC', () => {
  it('bonne signature : acceptée', () => {
    expect(verifier(entetes(signer(corps, T, env)), corps, T, env)).toBeNull();
  });

  it('clé = HKDF-SHA256(AUTH_SECRET, sel vide, « veridian-oidc-interne », 32), HMAC de `${ts}.${corps}` en hex', () => {
    const k = Buffer.from(hkdfSync('sha256', Buffer.from(env.AUTH_SECRET!, 'utf8'), Buffer.alloc(0), 'veridian-oidc-interne', 32));
    const attendue = createHmac('sha256', k).update(`${T}.${corps}`).digest('hex');
    expect(signer(corps, T, env)).toEqual({ [ENTETE_TS]: String(T), [ENTETE_SIG]: attendue });
  });

  it('fausse signature : refusée', () => {
    const h = signer(corps, T, env);
    h[ENTETE_SIG] = h[ENTETE_SIG].replace(/.$/, (c) => (c === '0' ? '1' : '0'));
    expect(verifier(entetes(h), corps, T, env)).toBe('signature');
  });

  it('signée avec un autre AUTH_SECRET : refusée', () => {
    expect(verifier(entetes(signer(corps, T, { AUTH_SECRET: 'un-autre-secret-0123456789-0123456789' } as NodeJS.ProcessEnv)), corps, T, env)).toBe('signature');
  });

  it('corps altéré : refusé', () => {
    expect(verifier(entetes(signer(corps, T, env)), '{"client_id":"analytics-abd"}', T, env)).toBe('signature');
  });

  it('expirée (61 s) ou venue du futur (61 s) : refusée ; 60 s pile : acceptée', () => {
    const h = entetes(signer(corps, T, env));
    expect(verifier(h, corps, T + 61_000, env)).toBe('hors_fenetre');
    expect(verifier(h, corps, T - 61_000, env)).toBe('hors_fenetre');
    expect(verifier(h, corps, T + 60_000, env)).toBeNull();
  });

  it('horodatage changé sans resigner : refusé', () => {
    const h = signer(corps, T, env);
    h[ENTETE_TS] = String(T + 1);
    expect(verifier(entetes(h), corps, T, env)).toBe('signature');
  });

  it('en-têtes absents, horodatage illisible, signature tronquée : refusés', () => {
    expect(verifier(entetes({}), corps, T, env)).toBe('absente');
    expect(verifier(entetes({ [ENTETE_TS]: String(T) }), corps, T, env)).toBe('absente');
    expect(verifier(entetes({ [ENTETE_TS]: '1e12', [ENTETE_SIG]: 'ab' }), corps, T, env)).toBe('horodatage');
    expect(verifier(entetes({ [ENTETE_TS]: String(T), [ENTETE_SIG]: signer(corps, T, env)[ENTETE_SIG].slice(0, 10) }), corps, T, env)).toBe('signature');
  });

  it('sans AUTH_SECRET : rien ne se vérifie (fermé), rien ne se signe', () => {
    const h = entetes(signer(corps, T, env));
    expect(verifier(h, corps, T, {} as NodeJS.ProcessEnv)).toBe('cle');
    expect(() => signer(corps, T, {} as NodeJS.ProcessEnv)).toThrow();
  });
});
