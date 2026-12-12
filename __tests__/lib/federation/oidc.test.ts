// @vitest-environment node
/** Le dialogue OIDC contre un VRAI serveur (jetable) : tout ce qu'un fournisseur peut fausser est refusé, et le témoin passe. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { CHEMIN_RETOUR, COOKIE_FEDERATION, demarrer, ouvrir, sceller, terminer, TRANSACTION_S } from '@/lib/federation/oidc';
import type { IdpPret } from '@/lib/federation/idp';

const admis = vi.hoisted(() => ({ oui: true }));
vi.mock('@/lib/federation/idp', async (o) => ({ ...(await o<object>()), adresseAcceptee: () => admis.oui }));

import { ouvrirIdp, type Mensonge } from '../../../e2e/systeme-sso/lib/idp-jetable';

let idp: Awaited<ReturnType<typeof ouvrirIdp>>;
let i: IdpPret;
const RETOUR = 'https://hub.test/api/auth/federation/callback';
beforeAll(async () => {
  vi.stubEnv('FLUX_COOKIE_KEY', 'k'.repeat(40));
  idp = await ouvrirIdp(); // 127.0.0.1 : refusé en vrai, admis ici par le mock ci-dessous
  i = { id: 'idp1', tenantId: 'T', issuer: idp.issuer, clientId: idp.client.id, secret: idp.client.secret, domaines: ['client.test'], creationAuto: false, test: true };
});
afterAll(() => idp.fermer());
beforeEach(() => { idp.mentir(null); idp.dire({ sub: 'u-1', email: 'Jean@Client.test', email_verified: true, name: 'Jean' }); });

async function aller() {
  const d = await demarrer(i, RETOUR);
  const r = await fetch(d.url, { redirect: 'manual' });
  return { t: ouvrir(d.cookie)!, retour: new URL(r.headers.get('location')!), url: new URL(d.url) };
}

describe('demarrer', () => {
  it('code, PKCE S256, state et nonce neufs, retour exact ; la transaction se relit, et périt', async () => {
    const [a, b] = [await aller(), await aller()];
    const p = a.url.searchParams;
    expect([p.get('response_type'), p.get('code_challenge_method'), p.get('redirect_uri'), p.get('client_id')]).toEqual(['code', 'S256', RETOUR, idp.client.id]);
    expect([a.t.state === b.t.state, a.t.nonce === b.t.nonce, a.t.verifier === b.t.verifier]).toEqual([false, false, false]);
    const c = sceller({ idp: 'x', state: 's', nonce: 'n', verifier: 'v', exp: 1_000 });
    expect([ouvrir(c, 999_000)?.idp, ouvrir(c, 1_000_001), ouvrir(undefined), ouvrir('v1.a.b.c'), ouvrir(`${c.slice(0, -3)}AAA`, 999_000)]).toEqual(['x', null, null, null, null]);
  });
});

describe('demarrer, pour de vrai et pour un essai', () => {
  it('hors épreuve, l\'adresse jointe doit être publique : la nôtre n\'est jamais appelée', async () => {
    const avant = idp.demandes();
    await expect(demarrer({ ...i, test: false }, RETOUR)).rejects.toThrow();
    expect(idp.demandes()).toBe(avant);
  });
  it('l\'essai est scellé, et lui seul le dit', async () => {
    const d = await demarrer(i, RETOUR, undefined, undefined, undefined, { userId: 'P' });
    expect([ouvrir(d.cookie)?.essai, (await aller()).t.essai]).toEqual([{ userId: 'P' }, undefined]);
  });
});

describe('demarrer pour un ajout d\'adresse', () => {
  it('le fournisseur redemande la connexion, pour l\'adresse nommée ; qui l\'a demandé est scellé ; une connexion ordinaire n\'en dit rien', async () => {
    const d = await demarrer(i, RETOUR, undefined, { userId: 'U', email: 'jean@client.test' });
    const p = new URL(d.url).searchParams;
    expect([p.get('prompt'), p.get('login_hint'), ouvrir(d.cookie)?.ajout]).toEqual(['login', 'jean@client.test', { userId: 'U', email: 'jean@client.test' }]);
    const o = await aller();
    expect([o.url.searchParams.get('prompt'), o.t.ajout]).toEqual([null, undefined]);
  });
});

describe('terminer', () => {
  it('témoin : l\'identité dite, adresse en minuscules', async () => {
    const x = await aller();
    expect(await terminer(i, x.t, x.retour)).toEqual({ sub: 'u-1', email: 'jean@client.test', emailNie: false, nom: 'Jean', hd: null });
  });
  it.each<[Mensonge]>([['nonce'], ['audience'], ['emetteur'], ['signature'], ['expire']])('jeton faux (%s) : refusé', async (m) => {
    idp.mentir(m);
    const x = await aller();
    await expect(terminer(i, x.t, x.retour)).rejects.toThrow();
  });
  it('code rejoué, state d\'une autre transaction, code d\'un autre navigateur, code absent, erreur du fournisseur : refusés', async () => {
    const x = await aller();
    await terminer(i, x.t, x.retour);
    await expect(terminer(i, x.t, x.retour), 'rejoué').rejects.toThrow();
    const [a, b] = [await aller(), await aller()];
    await expect(terminer(i, b.t, a.retour), 'state').rejects.toThrow();
    const force = new URL(a.retour);
    force.searchParams.set('state', b.t.state);
    await expect(terminer(i, b.t, force), 'PKCE : le code d\'un autre').rejects.toThrow();
    const sans = new URL(RETOUR);
    sans.searchParams.set('state', a.t.state);
    await expect(terminer(i, a.t, sans)).rejects.toThrow();
    sans.searchParams.set('error', 'access_denied');
    await expect(terminer(i, a.t, sans)).rejects.toThrow();
  });
  it('adresse niée par le fournisseur : dite ; absente : nulle ; non dite : pas niée', async () => {
    const lire = async (x: Parameters<typeof idp.dire>[0]) => { idp.dire(x); const a = await aller(); return terminer(i, a.t, a.retour); };
    expect(await lire({ sub: 's', email: 'a@client.test', email_verified: false })).toMatchObject({ emailNie: true });
    expect(await lire({ sub: 's', email: 'a@client.test' })).toMatchObject({ emailNie: false });
    expect(await lire({ sub: 's' })).toMatchObject({ email: null });
  });
  it('adresses publiées par le fournisseur qui visent ailleurs que chez lui : refusé avant d\'envoyer code ou secret', async () => {
    admis.oui = false;
    await expect(demarrer(i, RETOUR)).rejects.toThrow('adresse_publiee_refusee');
    admis.oui = true;
  });
  it('en clair hors organisation de test : refusé avant tout échange', async () => {
    const n = idp.demandes();
    await expect(demarrer({ ...i, test: false }, RETOUR)).rejects.toThrow();
    expect(idp.demandes()).toBe(n);
  });
});

it('ce que le client configure chez lui ne bouge pas : adresse de retour, cookie, 10 min', () => {
  expect([CHEMIN_RETOUR, COOKIE_FEDERATION, TRANSACTION_S]).toEqual(['/api/auth/federation/callback', 'veridian-federation', 600]);
});

describe('réglé comme Infomaniak : RS256 seul, sub numérique, adresse personnelle non vérifiée, aucun domaine déclaré', () => {
  let rs: Awaited<ReturnType<typeof ouvrirIdp>>;
  beforeAll(async () => { rs = await ouvrirIdp('127.0.0.1', 'RS256'); });
  afterAll(() => rs.fermer());
  const passer = async (mensonge: Mensonge = null) => {
    const j: IdpPret = { ...i, issuer: rs.issuer, clientId: rs.client.id, secret: rs.client.secret, domaines: [] };
    rs.dire({ sub: '4815162342', email: 'perso@gmail.com', email_verified: false });
    rs.mentir(mensonge);
    const d = await demarrer(j, RETOUR, undefined, undefined, { userId: 'U' });
    const r = await fetch(d.url, { redirect: 'manual' });
    return { t: ouvrir(d.cookie)!, x: terminer(j, ouvrir(d.cookie)!, new URL(r.headers.get('location')!)) };
  };
  it('portée openid seule ; l\'identifiant revient, l\'adresse est dite niée ; qui relie est scellé', async () => {
    const { t, x } = await passer();
    expect([await x, rs.portee(), t.relier, t.ajout]).toEqual([expect.objectContaining({ sub: '4815162342', emailNie: true }), 'openid', { userId: 'U' }, undefined]);
  });
  it.each(['signature', 'nonce', 'audience', 'emetteur', 'expire'] as const)('jeton faux (%s) : refusé', async (m) => {
    await expect((await passer(m)).x).rejects.toThrow();
  });
});
