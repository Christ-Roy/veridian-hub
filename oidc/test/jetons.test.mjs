/**
 * Jetons au repos (VER-290) : aucun jeton d'oidc-provider ne se lit dans la base, la rotation de clé ne coupe personne.
 * Vrai PostgreSQL (schéma = migrations Prisma). Lancer : `cd oidc && npm test`.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { creerAdaptateur } from '../adaptateur.mjs';
import { deriver, INFO_CLIENTS } from '../cles.mjs';
import { cleNeuve, empreinte, lireTrousseau, ouvrir, sceller, TrousseauAbsent } from '../jetons.mjs';
import { JETONS_CLES, demarrerPg } from './aide.mjs';

const muet = { info() {}, warn() {} };
let base;
const adaptateur = (cles) => creerAdaptateur({ pool: base.pool, schema: 'hub_app', cleClients: deriver('x'.repeat(32), INFO_CLIENTS), trousseau: lireTrousseau(cles), journal: muet });
const lignes = async () => (await base.pool.query(`SELECT type, id, payload::text AS brut, payload FROM hub_app.oidc_payloads`)).rows;

before(async () => { base = await demarrerPg(); });
after(async () => { await base?.arreter?.(); });

describe('jetons.mjs', () => {
  it('scelle et ouvre ; un autre contexte ou une clé absente refusent', () => {
    const t = lireTrousseau(JETONS_CLES);
    const s = sceller(t, 'rt-secret', 'accounts|a|refresh_token');
    assert.match(s, /^j1\.t1\./);
    assert.ok(!s.includes('rt-secret'));
    assert.equal(ouvrir(t, s, 'accounts|a|refresh_token'), 'rt-secret');
    assert.throws(() => ouvrir(t, s, 'accounts|b|refresh_token'));
    assert.throws(() => ouvrir(lireTrousseau(cleNeuve('t9')), s, 'accounts|a|refresh_token'), /absente du trousseau/);
  });
  it('un trousseau douteux est refusé, jamais une clé faible', () => {
    for (const brut of ['', 't1:court', `T1:${Buffer.alloc(32).toString('base64url')}`, `${JETONS_CLES},${JETONS_CLES}`]) assert.throws(() => lireTrousseau(brut), TrousseauAbsent);
  });
  it('un adaptateur sans trousseau ne démarre pas', () => {
    assert.throws(() => creerAdaptateur({ pool: base.pool, schema: 'hub_app', cleClients: Buffer.alloc(32), trousseau: null, journal: muet }), /JETONS_CLES/);
  });
});

describe('adaptateur : rien de lisible en base', () => {
  it('jeton rafraîchi : identifiant en empreinte, contenu scellé, relu à l\'identique', async () => {
    const M = adaptateur(JETONS_CLES).Adaptateur('RefreshToken');
    const jeton = 'RT-valeur-porteuse-0123456789';
    const contenu = { jti: jeton, grantId: 'g-rt', accountId: 'acc-rt', clientId: 'crm-x', scope: 'openid offline_access' };
    await M.upsert(jeton, contenu, 3600);
    const l = (await lignes()).find((x) => x.type === 'RefreshToken' && x.payload.clientId === 'crm-x');
    assert.ok(l, 'ligne absente');
    assert.match(l.id, /^h1\.t1\.[0-9a-f]{64}$/);
    assert.deepEqual(Object.keys(l.payload).sort(), ['clientId', 'j']);
    assert.ok(!l.brut.includes(jeton) && !l.id.includes(jeton), 'le jeton se lit en base');
    assert.ok(!l.brut.includes('acc-rt'), 'le contenu se lit en base');
    assert.deepEqual(await M.find(jeton), contenu);
    assert.equal(await M.find(l.id), undefined, 'l\'empreinte vaut un jeton');
  });
  it('une ligne déplacée sur un autre identifiant ne s\'ouvre plus', async () => {
    const M = adaptateur(JETONS_CLES).Adaptateur('AccessToken');
    await M.upsert('AT-victime', { accountId: 'v', grantId: 'gv' }, 600);
    const t = lireTrousseau(JETONS_CLES);
    const idV = empreinte(t, 'AT-victime', 'oidc|AccessToken');
    const idA = empreinte(t, 'AT-attaquant', 'oidc|AccessToken');
    await base.pool.query(`INSERT INTO hub_app.oidc_payloads (id, type, payload, expires_at) SELECT $1, type, payload, expires_at FROM hub_app.oidc_payloads WHERE type = 'AccessToken' AND id = $2`, [idA, idV]);
    assert.equal(await M.find('AT-attaquant'), undefined);
  });
  it('une ligne d\'avant VER-290 se lit, puis rechiffrer la convertit', async () => {
    await base.pool.query(`INSERT INTO hub_app.oidc_payloads (id, type, payload, account_id, expires_at) VALUES ('RT-ancien', 'RefreshToken', $1, 'acc-a', now() + interval '1 hour')`, [{ jti: 'RT-ancien', accountId: 'acc-a', clientId: 'old' }]);
    const ad = adaptateur(JETONS_CLES);
    assert.equal((await ad.Adaptateur('RefreshToken').find('RT-ancien')).accountId, 'acc-a');
    assert.ok((await ad.rechiffrer()) >= 1);
    const clair = (await lignes()).filter((x) => !x.payload.j || x.brut.includes('RT-ancien') || x.id === 'RT-ancien');
    assert.deepEqual(clair, [], 'une ligne reste en clair');
    assert.equal((await ad.Adaptateur('RefreshToken').find('RT-ancien')).accountId, 'acc-a');
  });
  it('rotation : clé neuve en tête, tout est rechiffré, l\'ancienne clé peut partir', async () => {
    const M0 = adaptateur(JETONS_CLES).Adaptateur('Session');
    await M0.upsert('cookie-session', { accountId: 'acc-s', uid: 'u1' }, 600);
    await adaptateur(JETONS_CLES).Adaptateur('Grant').upsert('grant-1', { accountId: 'acc-s', clientId: 'crm-g' }, 600);
    const neuve = cleNeuve('t2');
    const pendant = adaptateur(`${neuve},${JETONS_CLES}`);
    assert.equal((await pendant.Adaptateur('Session').find('cookie-session')).accountId, 'acc-s', 'coupé pendant la rotation');
    await pendant.rechiffrer();
    const restes = (await lignes()).filter((x) => !String(x.payload.j).startsWith('j1.t2.'));
    assert.deepEqual(restes.map((x) => x.type), [], 'une ligne reste sous l\'ancienne clé');
    const apres = adaptateur(neuve);
    assert.equal((await apres.Adaptateur('Session').find('cookie-session')).accountId, 'acc-s');
    assert.equal((await apres.Adaptateur('Grant').find('grant-1')).clientId, 'crm-g');
    assert.equal((await apres.Adaptateur('RefreshToken').find('RT-valeur-porteuse-0123456789')).clientId, 'crm-x');
    assert.deepEqual(await apres.sessionsDuCompte('acc-s'), [{ accountId: 'acc-s', uid: 'u1' }]);
  });
});
