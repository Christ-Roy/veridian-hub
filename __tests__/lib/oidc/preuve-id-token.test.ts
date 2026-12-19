// @vitest-environment node
/**
 * Preuve OIDC présentée par une app pour ses poignées de délégation (VER-246 en OIDC, VER-275). Une app ne doit obtenir des poignées
 * que pour la personne qui vient d'entrer CHEZ ELLE, et seulement sur les organisations que sa session ouvre.
 */
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';

import { verifierIdToken } from '@/lib/oidc/preuve-id-token';

const ENV = { AUTH_URL: 'https://app.veridian.site' } as NodeJS.ProcessEnv;
const ISS = 'https://app.veridian.site/oidc';
const NOW = 1_797_000_000_000;
const PERSONNE = '7f1c2d3e-0000-4000-8000-000000000001';
let cle: Awaited<ReturnType<typeof generateKeyPair>>;
let autre: Awaited<ReturnType<typeof generateKeyPair>>;
let jwks: ReturnType<typeof createLocalJWKSet>;

beforeAll(async () => {
  cle = await generateKeyPair('ES256');
  autre = await generateKeyPair('ES256');
  jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(cle.publicKey)), kid: 'k1', alg: 'ES256' }] });
});

async function jeton(o: { aud?: string; iss?: string; ageS?: number; orgs?: unknown; avec?: 'autre' } = {}) {
  const claims: Record<string, unknown> = { email: 'a@b.c' };
  if (o.orgs !== undefined) claims.veridian_orgs = o.orgs;
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'ES256', kid: 'k1' })
    .setIssuer(o.iss ?? ISS)
    .setAudience(o.aud ?? 'prospection-abc')
    .setSubject(PERSONNE)
    .setIssuedAt(Math.floor(NOW / 1000) - (o.ageS ?? 30))
    .setExpirationTime(Math.floor(NOW / 1000) + 3600)
    .sign(o.avec === 'autre' ? autre.privateKey : cle.privateKey);
}
const verifier = (t: string, clients = ['prospection-abc']) => verifierIdToken(t, clients, { cle: jwks, env: ENV, maintenant: NOW });

describe('verifierIdToken', () => {
  it('id_token frais de cette app : la personne et ses organisations ouvertes', async () => {
    const orgs = [{ id: 't1', nom: 'A', role: 'owner' }, { id: 't2', nom: 'B', role: 'member' }];
    expect(await verifier(await jeton({ orgs }))).toEqual({ hubUserId: PERSONNE, orgs: ['t1', 't2'] });
  });
  it('id_token remis à une AUTRE app : refusé', async () => {
    expect(await verifier(await jeton({ aud: 'notifuse-xyz', orgs: [] }))).toEqual({ refus: 'audience' });
  });
  it('autre émetteur, ou autre clé : refusé', async () => {
    expect(await verifier(await jeton({ iss: 'https://app.veridian.site', orgs: [] }))).toEqual({ refus: 'id_token_invalide' });
    expect(await verifier(await jeton({ avec: 'autre', orgs: [] }))).toEqual({ refus: 'id_token_invalide' });
  });
  it('plus de 10 minutes (et la minute de tolérance) : refusé', async () => {
    expect(await verifier(await jeton({ ageS: 12 * 60, orgs: [] }))).toEqual({ refus: 'trop_ancien' });
  });
  it('sans la portée veridian : aucune organisation, donc aucune poignée', async () => {
    expect(await verifier(await jeton())).toEqual({ hubUserId: PERSONNE, orgs: [] });
  });
  it('CASA 2.3.4 : alg none (jeton sans signature) refusé', async () => {
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const exp = Math.floor(NOW / 1000) + 3600;
    const forge = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ iss: ISS, aud: 'prospection-abc', sub: PERSONNE, iat: Math.floor(NOW / 1000) - 30, exp, veridian_orgs: [] })}.`;
    expect(await verifier(forge)).toEqual({ refus: 'id_token_invalide' });
  });
  it('CASA 2.3.4 : charge utile modifiée sous une signature valide d\'origine refusée', async () => {
    const t = await jeton({ orgs: [] });
    const [h, , s] = t.split('.');
    const charge = Buffer.from(JSON.stringify({ iss: ISS, aud: 'prospection-abc', sub: 'autre-personne', iat: Math.floor(NOW / 1000) - 30, exp: Math.floor(NOW / 1000) + 3600, veridian_orgs: [] })).toString('base64url');
    expect(await verifier(`${h}.${charge}.${s}`)).toEqual({ refus: 'id_token_invalide' });
  });
  it('CASA 2.3.4 : signature d\'un seul caractère altérée refusée', async () => {
    const t = await jeton({ orgs: [] });
    const i = t.lastIndexOf('.') + 5;
    const altere = t.slice(0, i) + (t[i] === 'A' ? 'B' : 'A') + t.slice(i + 1);
    expect(await verifier(altere)).toEqual({ refus: 'id_token_invalide' });
  });
});
