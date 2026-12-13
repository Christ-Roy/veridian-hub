/**
 * Comptes de service (VER-283, docs/CONTRAT-CLI.md §6) et échange RFC 8693 (§3 à §5) : secret, révocation, portées, audience, sujet, admin.
 */
import { randomUUID } from 'node:crypto';

import { exportJWK, generateKeyPair, jwtVerify, importJWK } from 'jose';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { creerCompte, echangerClientCredentials, espaceAutorise, listerOrphelins, portesValides, revocationDesComptes, revoquerCompte, verifierJetonService } from '@/lib/mcp/comptes-service';
import { echangerPourApp, portesPersonne } from '@/lib/mcp/echange';
import { mcpResource } from '@/lib/mcp/config';
import { empreinte, jetonAleatoire } from '@/lib/mcp/crypto';
import { OauthErreur, verifierAcces } from '@/lib/mcp/oauth';

import { fausseBase, type FausseBase } from './fausse-base';

const HUB_USER = '11111111-2222-3333-4444-555555555555';
const ORG = 'aaaaaaaa-0000-4000-8000-000000000001';
const AUTRE_ORG = 'aaaaaaaa-0000-4000-8000-000000000002';

let env: NodeJS.ProcessEnv;
let db: FausseBase;

beforeAll(async () => {
  const { privateKey } = await generateKeyPair('ES256', { extractable: true });
  const jwk = await exportJWK(privateKey);
  env = { MCP_SIGNING_JWK: JSON.stringify({ ...jwk, kid: 'test-kid', alg: 'ES256', use: 'sig' }), AUTH_URL: 'https://app.veridian.site' };
});

beforeEach(async () => {
  db = fausseBase();
  await db.mcpApp.create({ data: { appKey: 'notifuse', label: 'Notifuse', mcpUrl: 'https://notifuse.example/mcp', acces: 'tous', enabled: true } });
  // Comme en prod : le registre connaît le CRM sous `twenty`, le contrat sous `crm` (11/12).
  await db.mcpApp.create({ data: { appKey: 'twenty', label: 'CRM', mcpUrl: 'https://crm.example/mcp', acces: 'tous', enabled: true } });
  // Les organisations des comptes existent et vivent (13/12 : un compte d'une organisation morte n'obtient plus rien).
  await db.tenant.create({ data: { id: ORG, userId: HUB_USER, status: 'active' } });
  await db.tenant.create({ data: { id: AUTRE_ORG, userId: 'autre', status: 'active' } });
});

afterEach(() => {
  delete process.env.PLATFORM_ADMINS;
});

async function compteOrg(scopes = ['apps:lecture:notifuse', 'apps:ecriture:notifuse']) {
  return creerCompte(db as never, { tenantId: ORG, nom: 'Synchro staging', scopes, creePar: HUB_USER });
}

/** Vérifie comme le ferait une app : clé publique seule (JWKS), aud = notifuse, iss du Hub. */
async function verifierAvecCle(jeton: string) {
  const { d: _d, ...pub } = JSON.parse(env.MCP_SIGNING_JWK!);
  const cle = await importJWK(pub, 'ES256');
  return jwtVerify(jeton, cle, { audience: 'notifuse', issuer: 'https://app.veridian.site' });
}

describe('portées', () => {
  it.each([
    [['apps:lecture:notifuse'], true],
    [['apps:ecriture:crm', 'apps:lecture:notifuse'], true],
    [['apps:admin:notifuse'], false],
    [['mcp'], false],
    [['apps:lecture:notifuse', 'apps:lecture:notifuse'], false],
    [[], false],
  ])('%j → %s', (portees, attendu) => {
    expect(portesValides(portees) !== null).toBe(attendu);
  });
});

describe('compte de service d\'organisation', () => {
  it('le secret n\'est rendu qu\'une fois, seule son empreinte est stockée, et la création est tracée', async () => {
    const c = await compteOrg();
    expect(c.client_secret.startsWith('mcpx_')).toBe(true);
    const ligne = db.oauthServiceAccount.lignes[0];
    expect(ligne.secretHash).toBe(empreinte(c.client_secret));
    expect(JSON.stringify(ligne)).not.toContain(c.client_secret);
    expect(db.auditLog.lignes.some((l) => l.action === 'oauth.service.create')).toBe(true);
  });

  it('une portée d\'app inconnue ou coupée est refusée à la création', async () => {
    await db.mcpApp.create({ data: { appKey: 'coupee', label: 'C', mcpUrl: 'https://c', acces: 'tous', enabled: false } });
    await expect(creerCompte(db as never, { tenantId: ORG, nom: 'x', scopes: ['apps:lecture:coupee'], creePar: HUB_USER })).rejects.toThrow(OauthErreur);
    await expect(creerCompte(db as never, { tenantId: ORG, nom: 'x', scopes: ['apps:lecture:inconnue'], creePar: HUB_USER })).rejects.toThrow(OauthErreur);
  });

  it('client_credentials : bon secret → jeton mcps_ d\'une heure', async () => {
    const c = await compteOrg();
    const j = await echangerClientCredentials(db as never, { client_id: c.client_id, client_secret: c.client_secret });
    expect(j.access_token.startsWith('mcps_')).toBe(true);
    expect(j.expires_in).toBe(3600);
    expect(j.scope).toBe('apps:lecture:notifuse apps:ecriture:notifuse');
  });

  it('client_credentials : mauvais secret refusé', async () => {
    const c = await compteOrg();
    await expect(echangerClientCredentials(db as never, { client_id: c.client_id, client_secret: 'mcpx_faux' })).rejects.toMatchObject({ code: 'invalid_client' });
  });

  it('client_credentials : compte révoqué refusé, et ses jetons ne passent plus', async () => {
    const c = await compteOrg();
    const j = await echangerClientCredentials(db as never, { client_id: c.client_id, client_secret: c.client_secret });
    expect(await revoquerCompte(db as never, { id: c.id, tenantId: ORG, acteur: HUB_USER })).toBe(true);
    await expect(echangerClientCredentials(db as never, { client_id: c.client_id, client_secret: c.client_secret })).rejects.toMatchObject({ code: 'invalid_client' });
    expect(await verifierJetonService(db as never, j.access_token)).toBeNull();
  });

  it('client_credentials : une portée non déclarée est refusée', async () => {
    const c = await compteOrg(['apps:lecture:notifuse']);
    await expect(echangerClientCredentials(db as never, { client_id: c.client_id, client_secret: c.client_secret, scope: 'apps:ecriture:notifuse' })).rejects.toMatchObject({ code: 'invalid_scope' });
  });

  it('révoquer un compte d\'une autre organisation ne fait rien', async () => {
    const c = await compteOrg();
    expect(await revoquerCompte(db as never, { id: c.id, tenantId: AUTRE_ORG, acteur: HUB_USER })).toBe(false);
  });

  it('échange RFC 8693 : JWT pour l\'app, sujet service, org du compte, sans adresse ni rôle', async () => {
    const c = await compteOrg();
    const j = await echangerClientCredentials(db as never, { client_id: c.client_id, client_secret: c.client_secret });
    const r = await echangerPourApp(db as never, { subject_token: j.access_token, subject_token_type: 'urn:ietf:params:oauth:token-type:access_token', audience: 'notifuse' }, env);
    const { payload } = await verifierAvecCle(r.access_token);
    expect(payload.veridian_sujet).toBe('service');
    expect(payload.veridian_org).toBe(ORG);
    expect(payload.veridian_compte).toBe(c.id);
    expect(payload.email).toBeUndefined();
    expect(payload.veridian_role).toBeUndefined();
    expect(payload.sub).toBe(c.id);
    expect(r.expires_in).toBeLessThanOrEqual(900);
  });

  it('échange : une audience hors des portées du compte est refusée (pas de repli)', async () => {
    const c = await compteOrg();
    const j = await echangerClientCredentials(db as never, { client_id: c.client_id, client_secret: c.client_secret });
    await expect(echangerPourApp(db as never, { subject_token: j.access_token, subject_token_type: 'urn:ietf:params:oauth:token-type:access_token', audience: 'crm' }, env)).rejects.toMatchObject({ code: 'invalid_scope' });
  });

  it('échange : une application coupée ou inconnue est refusée', async () => {
    const c = await compteOrg();
    const j = await echangerClientCredentials(db as never, { client_id: c.client_id, client_secret: c.client_secret });
    await expect(echangerPourApp(db as never, { subject_token: j.access_token, subject_token_type: 'urn:ietf:params:oauth:token-type:access_token', audience: 'fantome' }, env)).rejects.toMatchObject({ code: 'invalid_target' });
  });
});

describe('compte de service plateforme', () => {
  it('sans tenant : aucun veridian_org dans le JWT', async () => {
    const c = await creerCompte(db as never, { tenantId: null, nom: 'Synchro Mail', scopes: ['apps:ecriture:notifuse'], creePar: HUB_USER });
    const j = await echangerClientCredentials(db as never, { client_id: c.client_id, client_secret: c.client_secret });
    const r = await echangerPourApp(db as never, { subject_token: j.access_token, subject_token_type: 'urn:ietf:params:oauth:token-type:access_token', audience: 'notifuse' }, env);
    const { payload } = await verifierAvecCle(r.access_token);
    expect(payload.veridian_sujet).toBe('service');
    expect(payload.veridian_org).toBeUndefined();
    expect(payload.veridian_role).toBeUndefined();
  });
});

describe('échange pour une personne', () => {
  async function jetonPersonne(orgs: string[] = [ORG]) {
    await db.user.create({ data: { id: 'u1', supabaseUserId: HUB_USER, email: 'client@exemple.fr', name: 'Client', emailVerified: new Date() } });
    await db.oauthClient.create({ data: { clientId: 'mcpc_cli', name: 'CLI', redirectUris: [] } });
    // Règle « action » : l'app est ouverte à ce compte dans son organisation (acces.ts, activation explicite).
    await db.tenantApp.create({ data: { userId: HUB_USER, appKey: 'notifuse', enabled: true } });
    const brut = jetonAleatoire('mcpt');
    await db.oauthToken.create({
      data: { tokenHash: empreinte(brut), kind: 'access', familyId: randomUUID(), clientId: 'mcpc_cli', hubUserId: HUB_USER, scope: 'veridian', resource: mcpResource(), orgs, expiresAt: new Date(Date.now() + 3600_000) },
    });
    return brut;
  }

  it('personne : app non ouverte à ce compte dans ses organisations → invalid_target', async () => {
    const brut = await jetonPersonne();
    await db.tenantApp.create({ data: { userId: HUB_USER, appKey: 'crm', enabled: false } });
    await expect(echangerPourApp(db as never, { subject_token: brut, subject_token_type: 'urn:ietf:params:oauth:token-type:access_token', audience: 'crm' }, env)).rejects.toMatchObject({ code: 'invalid_target' });
  });

  // 11/12 : la première version exigeait une organisation PROUVÉE par un fournisseur fédéré ; un client sans SSO d'organisation
  // (orgs vide, le cas courant) était refusé partout. Même règle que la porte MCP : ses organisations vivantes, hors fermées.
  it('personne sans organisation fédérée : l\'app ouverte à son compte donne un jeton', async () => {
    const brut = await jetonPersonne([]);
    const r = await echangerPourApp(db as never, { subject_token: brut, subject_token_type: 'urn:ietf:params:oauth:token-type:access_token', audience: 'notifuse', client_id: 'mcpc_cli' }, env);
    expect(r.issued_token_type).toBe('urn:ietf:params:oauth:token-type:jwt');
  });

  it('JWT personne : email, orgs prouvées, pas de rôle admin', async () => {
    const brut = await jetonPersonne();
    expect(await verifierAcces(db as never, brut)).not.toBeNull();
    const r = await echangerPourApp(db as never, { subject_token: brut, subject_token_type: 'urn:ietf:params:oauth:token-type:access_token', audience: 'notifuse', client_id: 'mcpc_cli' }, env);
    const { payload } = await verifierAvecCle(r.access_token);
    expect(payload.veridian_sujet).toBe('personne');
    expect(payload.email).toBe('client@exemple.fr');
    expect(payload.orgs).toEqual([ORG]);
    expect(payload.veridian_role).toBeUndefined();
    expect(payload.scope).toBe(portesPersonne('notifuse'));
  });

  it('veridian_role = admin_plateforme seulement pour un identifiant de PLATFORM_ADMINS', async () => {
    const brut = await jetonPersonne();
    process.env.PLATFORM_ADMINS = HUB_USER;
    const r = await echangerPourApp(db as never, { subject_token: brut, subject_token_type: 'urn:ietf:params:oauth:token-type:access_token', audience: 'notifuse' }, env);
    const { payload } = await verifierAvecCle(r.access_token);
    expect(payload.veridian_role).toBe('admin_plateforme');
  });

  it('jeton client différent de celui qui l\'a émis : refusé', async () => {
    const brut = await jetonPersonne();
    await expect(echangerPourApp(db as never, { subject_token: brut, subject_token_type: 'urn:ietf:params:oauth:token-type:access_token', audience: 'notifuse', client_id: 'autre' }, env)).rejects.toMatchObject({ code: 'invalid_grant' });
  });
});

describe('isolation par organisation', () => {
  it('un compte d\'organisation ne voit jamais un espace hors de la sienne, ni un compte plateforme aucun espace', () => {
    expect(espaceAutorise({ tenantId: ORG }, ORG)).toBe(true);
    expect(espaceAutorise({ tenantId: ORG }, AUTRE_ORG)).toBe(false);
    expect(espaceAutorise({ tenantId: null }, ORG)).toBe(false);
  });
});

// VER-283 (12/12) : le CRM s'appelle `crm` à l'audience et `twenty` au registre. Un compte qui le nomme d'une façon ou de l'autre
// obtient un jeton `aud: crm` ; avant, l'échange cherchait `apps:*:crm` et refusait tout compte déclaré `apps:*:twenty`.
describe('le CRM sous ses deux noms', () => {
  it.each([['apps:ecriture:crm'], ['apps:ecriture:twenty']])('compte plateforme %s → jeton aud crm', async (portee) => {
    const c = await creerCompte(db as never, { tenantId: null, nom: 'opérateur bastion', scopes: [portee], creePar: 'token:ADMIN_SECRET' });
    const j = await echangerClientCredentials(db as never, { client_id: c.client_id, client_secret: c.client_secret });
    const r = await echangerPourApp(db as never, { subject_token: j.access_token, subject_token_type: 'urn:ietf:params:oauth:token-type:access_token', audience: 'crm' }, env);
    const { d: _d, ...pub } = JSON.parse(env.MCP_SIGNING_JWK!);
    const { payload } = await jwtVerify(r.access_token, await importJWK(pub, 'ES256'), { audience: 'crm', issuer: 'https://app.veridian.site' });
    expect(payload.veridian_sujet).toBe('service');
    expect(payload.veridian_org).toBeUndefined();
    expect(r.scope).toBe(portee);
  });
  it('un compte du seul Mail n\'obtient rien pour le CRM', async () => {
    const c = await creerCompte(db as never, { tenantId: null, nom: 'x', scopes: ['apps:ecriture:notifuse'], creePar: 'token:ADMIN_SECRET' });
    const j = await echangerClientCredentials(db as never, { client_id: c.client_id, client_secret: c.client_secret });
    await expect(echangerPourApp(db as never, { subject_token: j.access_token, subject_token_type: 'urn:ietf:params:oauth:token-type:access_token', audience: 'crm' }, env)).rejects.toMatchObject({ code: 'invalid_scope' });
  });
});

/**
 * Faille mesurée par Analytics le 13/12 : un compte de service d'organisation survivait à `hub delete-tenant`, l'échange émettait encore
 * un JWT dont veridian_org était le tenant supprimé, et la liste de l'organisation ne le montrait plus. Défense à l'émission + révocation.
 */
describe('organisation morte : aucun jeton, comptes révoqués, orphelins visibles', () => {
  const identifiants = async () => {
    const c = await compteOrg();
    return { c, cc: { grant_type: 'client_credentials', client_id: c.client_id, client_secret: c.client_secret } };
  };
  const tuer = async (etat: 'supprimee' | 'suspendue' | 'absente') => {
    const i = db.tenant.lignes.findIndex((t: { id: string }) => t.id === ORG);
    if (etat === 'absente') db.tenant.lignes.splice(i, 1);
    else Object.assign(db.tenant.lignes[i], etat === 'supprimee' ? { deletedAt: new Date(), status: 'deleted' } : { status: 'suspended' });
  };

  it.each(['supprimee', 'suspendue', 'absente'] as const)('organisation %s : client_credentials refusé', async (etat) => {
    const { cc } = await identifiants();
    await tuer(etat);
    await expect(echangerClientCredentials(db as never, cc)).rejects.toThrow(/organisation/);
  });

  it('jeton émis vivant, organisation supprimée ensuite : le jeton ne vaut plus rien, l\'échange vers une app est refusé', async () => {
    const { cc } = await identifiants();
    const t = await echangerClientCredentials(db as never, cc);
    expect(await verifierJetonService(db as never, t.access_token)).not.toBeNull();
    await tuer('supprimee');
    expect(await verifierJetonService(db as never, t.access_token)).toBeNull();
    await expect(echangerPourApp(db as never, { subject_token: t.access_token, subject_token_type: 'urn:ietf:params:oauth:token-type:access_token', audience: 'notifuse' }, env)).rejects.toThrow();
  });

  it('un compte plateforme n\'a pas d\'organisation : il reste servi', async () => {
    const c = await creerCompte(db as never, { tenantId: null, nom: 'opérateur', scopes: ['apps:ecriture:notifuse'], creePar: HUB_USER });
    const t = await echangerClientCredentials(db as never, { grant_type: 'client_credentials', client_id: c.client_id, client_secret: c.client_secret });
    expect(await verifierJetonService(db as never, t.access_token)).not.toBeNull();
  });

  it('revocationDesComptes : les comptes de CES organisations seulement', async () => {
    const a = await compteOrg();
    const b = await creerCompte(db as never, { tenantId: AUTRE_ORG, nom: 'autre', scopes: ['apps:lecture:notifuse'], creePar: HUB_USER });
    expect((await revocationDesComptes(db as never, [ORG])).count).toBe(1);
    const lu = (id: string) => db.oauthServiceAccount.lignes.find((l: { id: string }) => l.id === id);
    expect([Boolean(lu(a.id).revokedAt), Boolean(lu(b.id).revokedAt)]).toEqual([true, false]);
  });

  it('listerOrphelins : les comptes d\'une organisation morte, avec la commande de révocation ; jamais de secret', async () => {
    const vivant = await creerCompte(db as never, { tenantId: AUTRE_ORG, nom: 'vivant', scopes: ['apps:lecture:notifuse'], creePar: HUB_USER });
    const mort = await compteOrg();
    await tuer('absente');
    const o = await listerOrphelins(db as never);
    expect(o.map((x) => x.id)).toEqual([mort.id]);
    expect(o[0].revoquer).toBe(`hub compte-service revoquer ${mort.id}`);
    expect(JSON.stringify(o)).not.toContain(mort.client_secret);
    expect(o.map((x) => x.id)).not.toContain(vivant.id);
  });
});

