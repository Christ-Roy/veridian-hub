/**
 * hub-oidc de bout en bout : vrai PostgreSQL (schéma = migration Prisma), faux Next signé, client OIDC à la main.
 * Lancer : `cd oidc && npm test` (sur le bastion : `lourd-si-bastion sh -c 'cd oidc && npm ci && npm test'`).
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { creerAdaptateur } from '../adaptateur.mjs';
import { deriver, INFO_CLIENTS } from '../cles.mjs';
import { empreinte, lireTrousseau } from '../jetons.mjs';
import {
  EMETTEUR, JETONS_CLES, PUBLIC, deconnecterParLeHub, demarrerFauxNext, demarrerOidc, demarrerPg, demarrerRecepteur, echangerCode, inscrireClient,
  jwkDeTest, navigateur, pkce, rafraichir, retourClient, urlAutorisation, verifierJwt,
} from './aide.mjs';

const CLIENT = 'analytics-test';
const SECRET_CLIENT = 'secret-client-de-test-0123456789';
const REDIRECT = 'https://analytics.app.veridian.site/api/auth/oauth2/callback/veridian';
const maintenant = Math.floor(Date.now() / 1000);
const ALICE = { hub_user_id: '11111111-1111-4111-8111-111111111111', email: 'alice@exemple.test', email_verified: true, nom: 'Alice', auth_time: maintenant - 100, orgs: [{ id: 'tenant-1', nom: 'Org Alice', role: 'owner' }] };
const BOB = { hub_user_id: '22222222-2222-4222-8222-222222222222', email: 'bob@exemple.test', email_verified: true, nom: 'Bob', auth_time: maintenant - 50, amr: ['fed'], orgs: [] };
const NONPROUVE = { hub_user_id: '33333333-3333-4333-8333-333333333333', email: 'np@exemple.test', email_verified: false, nom: '', auth_time: maintenant - 10, orgs: [] };

let base; let next; let oidc; let recepteur; let jwk; let mauvaisNext; let oidcMauvaiseCle;

before(async () => {
  base = await demarrerPg();
  next = await demarrerFauxNext();
  next.etat.comptes = { a: ALICE, b: BOB, np: NONPROUVE };
  recepteur = await demarrerRecepteur();
  jwk = jwkDeTest();
  oidc = await demarrerOidc({ pool: base.pool, hubUrl: next.url, jwk });
  // Un Next qui n'a pas la même clé interne : toute réponse est un 401 pour hub-oidc.
  mauvaisNext = await demarrerFauxNext({ secret: 'un-autre-auth-secret-0123456789abcdef' });
  mauvaisNext.etat.comptes = next.etat.comptes;
  oidcMauvaiseCle = await demarrerOidc({ pool: base.pool, hubUrl: mauvaisNext.url, jwk });
  await inscrireClient(base.pool, { clientId: CLIENT, secret: SECRET_CLIENT, redirect: REDIRECT, backchannel: recepteur.url });
});

after(async () => {
  for (const s of [oidc, oidcMauvaiseCle, next, mauvaisNext, recepteur]) await s?.arreter();
  await base?.arreter();
});

/** Une autorisation complète : rend la redirection vers le client et le vérifieur PKCE. */
async function autoriser(nav, { prompt, cible = oidc, ...reste } = {}) {
  const { verifieur, defi } = pkce();
  const r = await nav.aller(urlAutorisation({ clientId: CLIENT, redirect: REDIRECT, defi, prompt, ...reste }));
  return { r, retour: retourClient(r, REDIRECT), verifieur, cible };
}

async function codeVersJetons({ retour, verifieur }) {
  assert.ok(retour?.code, `pas de code : ${JSON.stringify(retour)}`);
  const { status, corps } = await echangerCode(oidc.base, { clientId: CLIENT, secret: SECRET_CLIENT, code: retour.code, redirect: REDIRECT, verifieur });
  assert.equal(status, 200, JSON.stringify(corps));
  return corps;
}

describe('hub-oidc', () => {
  it('discovery : émetteur sous /oidc, code seul, PKCE S256, back-channel, aucune inscription', async () => {
    const r = await fetch(`${oidc.base}/oidc/.well-known/openid-configuration`, { headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'app.veridian.site' } });
    assert.equal(r.status, 200);
    const d = await r.json();
    assert.equal(d.issuer, EMETTEUR);
    assert.equal(d.authorization_endpoint, `${EMETTEUR}/auth`);
    assert.equal(d.token_endpoint, `${EMETTEUR}/token`);
    assert.equal(d.jwks_uri, `${EMETTEUR}/jwks`);
    assert.equal(d.userinfo_endpoint, `${EMETTEUR}/me`);
    assert.equal(d.end_session_endpoint, `${EMETTEUR}/session/end`);
    assert.deepEqual(d.response_types_supported, ['code']);
    assert.deepEqual(d.code_challenge_methods_supported, ['S256']);
    assert.deepEqual(d.id_token_signing_alg_values_supported, ['ES256']);
    assert.equal(d.backchannel_logout_supported, true);
    assert.equal(d.registration_endpoint, undefined);
    assert.deepEqual([...d.scopes_supported].sort(), ['email', 'openid', 'profile', 'veridian']);
    const jwks = await (await fetch(`${oidc.base}/oidc/jwks`)).json();
    assert.deepEqual(jwks.keys.map((k) => k.kid), [jwk.kid]);
    assert.ok(jwks.keys.every((k) => !k.d), 'clé privée publiée');
  });

  it('prompt=none sans session du Hub : login_required, aucun code', async () => {
    const { retour } = await autoriser(navigateur(oidc.base), { prompt: 'none' });
    assert.equal(retour?.error, 'login_required');
    assert.equal(retour.code, undefined);
  });

  it('prompt=none avec session du Hub, PREMIER passage (aucune session OIDC) : code sans écran, jetons vérifiés sur le JWKS', async () => {
    const nav = navigateur(oidc.base);
    nav.pot.set('hub', 'a');
    const a = await autoriser(nav, { prompt: 'none' });
    assert.equal(a.retour?.error, undefined, JSON.stringify(a.retour));
    assert.equal(a.retour.state, 's-1');
    assert.equal(a.retour.iss, EMETTEUR);
    const jetons = await codeVersJetons(a);
    const { tete, charge } = await verifierJwt(oidc.base, jetons.id_token);
    assert.equal(tete.kid, jwk.kid);
    assert.equal(charge.iss, EMETTEUR);
    assert.equal(charge.aud, CLIENT);
    assert.equal(charge.sub, ALICE.hub_user_id);
    assert.equal(charge.nonce, 'n-1');
    assert.equal(charge.email, ALICE.email);
    assert.equal(charge.email_verified, true);
    assert.equal(charge.name, 'Alice');
    assert.deepEqual(charge.veridian_orgs, ALICE.orgs);
    assert.equal(charge.auth_time, ALICE.auth_time);
    assert.equal(charge.amr, undefined, 'amr émis alors que le Hub ne l\'a pas donné');
    assert.ok(charge.sid, 'sid absent');
    assert.ok(charge.exp - charge.iat <= 600, 'id_token de plus de 10 min');
    assert.ok(jetons.expires_in <= 600, 'jeton d\'accès de plus de 10 min');
    assert.ok(jetons.refresh_token, 'pas de jeton rafraîchi');

    // userinfo : mêmes revendications, par le jeton d'accès.
    const ui = await (await fetch(`${oidc.base}/oidc/me`, { headers: { authorization: `Bearer ${jetons.access_token}`, 'x-forwarded-proto': 'https', 'x-forwarded-host': 'app.veridian.site' } })).json();
    assert.equal(ui.sub, ALICE.hub_user_id);
    assert.deepEqual(ui.veridian_orgs, ALICE.orgs);

    // Rafraîchi : tourné à chaque usage, l'ancien est refusé.
    const r1 = await rafraichir(oidc.base, { clientId: CLIENT, secret: SECRET_CLIENT, refresh: jetons.refresh_token });
    assert.equal(r1.status, 200, JSON.stringify(r1.corps));
    assert.notEqual(r1.corps.refresh_token, jetons.refresh_token);
    const vieux = await rafraichir(oidc.base, { clientId: CLIENT, secret: SECRET_CLIENT, refresh: jetons.refresh_token });
    assert.equal(vieux.corps.error, 'invalid_grant');
    // Rejeu d'un jeton rafraîchi déjà tourné : toute l'autorisation tombe, le jeton neuf compris.
    assert.equal((await rafraichir(oidc.base, { clientId: CLIENT, secret: SECRET_CLIENT, refresh: r1.corps.refresh_token })).corps.error, 'invalid_grant');

    // Le code ne sert qu'une fois.
    const encore = await echangerCode(oidc.base, { clientId: CLIENT, secret: SECRET_CLIENT, code: a.retour.code, redirect: REDIRECT, verifieur: a.verifieur });
    assert.equal(encore.status, 400);
    assert.equal(encore.corps.error, 'invalid_grant');

    // Second passage : la session OIDC existe, même sid.
    const b = await autoriser(nav, { prompt: 'none' });
    const jetons2 = await codeVersJetons(b);
    assert.equal((await verifierJwt(oidc.base, jetons2.id_token)).charge.sid, charge.sid);
  });

  it('interactif sans session du Hub : /login?callbackUrl=<cette /oidc/auth>, puis retour et code sans écran', async () => {
    const nav = navigateur(oidc.base);
    const { r } = await autoriser(nav, { state: 's-interactif' });
    assert.equal(r.status, 303);
    const loc = new URL(r.headers.get('location'));
    assert.equal(`${loc.origin}${loc.pathname}`, `${PUBLIC}/login`);
    const callback = loc.searchParams.get('callbackUrl');
    assert.match(callback, /^\/oidc\/auth\?/, 'callbackUrl doit être un chemin relatif (safe-callback refuse les URL absolues)');
    const retourUrl = new URL(callback, PUBLIC);
    assert.equal(`${retourUrl.origin}${retourUrl.pathname}`, `${EMETTEUR}/auth`);
    assert.equal(retourUrl.searchParams.get('state'), 's-interactif');
    assert.equal(retourUrl.searchParams.get('client_id'), CLIENT);
    // Le Hub connecte le navigateur puis le renvoie à callbackUrl.
    nav.pot.set('hub', 'a');
    const fin = await nav.aller(retourUrl.href);
    const retour = retourClient(fin, REDIRECT);
    assert.ok(retour?.code, `pas de code au retour : ${fin.status} ${fin.headers.get('location')}`);
    assert.equal(retour.state, 's-interactif');
  });

  it('adresse non prouvée : interaction_required (prompt=none), /dashboard (interactif), jamais de code', async () => {
    const nav = navigateur(oidc.base);
    nav.pot.set('hub', 'np');
    const { retour } = await autoriser(nav, { prompt: 'none' });
    assert.equal(retour?.error, 'interaction_required');
    const { r } = await autoriser(nav);
    assert.equal(r.status, 303);
    assert.equal(r.headers.get('location'), `${PUBLIC}/dashboard`);
  });

  it('session OIDC d\'un autre compte : elle suit le Hub, l\'ancien compte reçoit sa déconnexion back-channel', async () => {
    const nav = navigateur(oidc.base);
    nav.pot.set('hub', 'a');
    const jetonsA = await codeVersJetons(await autoriser(nav, { prompt: 'none' }));
    const sidA = (await verifierJwt(oidc.base, jetonsA.id_token)).charge.sid;
    const avant = recepteur.recus.length;
    nav.pot.set('hub', 'b');
    const jetonsB = await codeVersJetons(await autoriser(nav, { prompt: 'none' }));
    const { charge } = await verifierJwt(oidc.base, jetonsB.id_token);
    assert.equal(charge.sub, BOB.hub_user_id);
    assert.deepEqual(charge.amr, ['fed']);
    assert.notEqual(charge.sid, sidA);
    const logouts = await Promise.all(recepteur.recus.slice(avant).map((j) => verifierJwt(oidc.base, j)));
    const pourA = logouts.find((l) => l.charge.sub === ALICE.hub_user_id && l.charge.sid === sidA);
    assert.ok(pourA, 'aucune déconnexion back-channel pour l\'ancien compte');
    assert.ok(pourA.charge.events?.['http://schemas.openid.net/event/backchannel-logout']);
    assert.equal(pourA.charge.aud, CLIENT);
    // Le jeton rafraîchi de l'ancienne session est mort.
    const r = await rafraichir(oidc.base, { clientId: CLIENT, secret: SECRET_CLIENT, refresh: jetonsA.refresh_token });
    assert.equal(r.corps.error, 'invalid_grant');
  });

  it('le Hub déconnecté : la session OIDC finit au passage suivant (login_required, back-channel)', async () => {
    const nav = navigateur(oidc.base);
    nav.pot.set('hub', 'a');
    const jetons = await codeVersJetons(await autoriser(nav, { prompt: 'none' }));
    const avant = recepteur.recus.length;
    nav.pot.delete('hub');
    const { retour } = await autoriser(nav, { prompt: 'none' });
    assert.equal(retour?.error, 'login_required');
    assert.ok(recepteur.recus.length > avant, 'aucune déconnexion back-channel');
    const r = await rafraichir(oidc.base, { clientId: CLIENT, secret: SECRET_CLIENT, refresh: jetons.refresh_token });
    assert.equal(r.corps.error, 'invalid_grant');
  });

  it('signature interne fausse ou Hub muet : fermé par défaut, aucun code', async () => {
    // hub-oidc et Next n'ont pas la même clé : Next répond 401.
    const nav = navigateur(oidcMauvaiseCle.base);
    nav.pot.set('hub', 'a');
    const { verifieur: _v, defi } = pkce();
    const r = await nav.aller(urlAutorisation({ clientId: CLIENT, redirect: REDIRECT, defi, prompt: 'none' }));
    assert.equal(retourClient(r, REDIRECT)?.error, 'temporarily_unavailable');
    assert.ok(mauvaisNext.etat.appels.length > 0, 'le faux Next n\'a pas été appelé');
    // Interactif : l'interaction se termine en erreur chez le client, sans écran de connexion.
    const i = await nav.aller(urlAutorisation({ clientId: CLIENT, redirect: REDIRECT, defi }));
    assert.equal(i.status, 303);
    assert.match(i.headers.get('location'), /^\/oidc\/interaction\//);
    const fin = await nav.aller(i.headers.get('location'));
    const reprise = await nav.aller(fin.headers.get('location'));
    assert.equal(retourClient(reprise, REDIRECT)?.error, 'temporarily_unavailable');

    for (const mode of ['panne', 'hors_contrat']) {
      next.etat.mode = mode;
      try {
        const n = navigateur(oidc.base);
        n.pot.set('hub', 'a');
        const { retour } = await autoriser(n, { prompt: 'none' });
        assert.equal(retour?.error, 'temporarily_unavailable', mode);
      } finally {
        next.etat.mode = 'normal';
      }
    }
  });

  it('/oidc-interne/deconnecter : signature fausse refusée ; vraie, sessions détruites et back-channel envoyé', async () => {
    const nav = navigateur(oidc.base);
    nav.pot.set('hub', 'b');
    const jetons = await codeVersJetons(await autoriser(nav, { prompt: 'none' }));
    const sid = (await verifierJwt(oidc.base, jetons.id_token)).charge.sid;

    const faux = await deconnecterParLeHub(oidc.base, BOB.hub_user_id, { sigFausse: true });
    assert.equal(faux.status, 401);
    const autreCle = await deconnecterParLeHub(oidc.base, BOB.hub_user_id, { secret: 'un-autre-auth-secret-0123456789abcdef' });
    assert.equal(autreCle.status, 401);
    assert.equal((await rafraichir(oidc.base, { clientId: CLIENT, secret: SECRET_CLIENT, refresh: jetons.refresh_token })).status, 200, 'un appel refusé a quand même déconnecté');

    const avant = recepteur.recus.length;
    const vrai = await deconnecterParLeHub(oidc.base, BOB.hub_user_id);
    assert.equal(vrai.status, 200, JSON.stringify(vrai.corps));
    assert.ok(vrai.corps.sessions >= 1);
    assert.ok(vrai.corps.deconnexions >= 1);
    const logouts = await Promise.all(recepteur.recus.slice(avant).map((j) => verifierJwt(oidc.base, j)));
    assert.ok(logouts.some((l) => l.charge.sub === BOB.hub_user_id && l.charge.sid === sid), 'back-channel absent ou sans le sid de la session');
    const { rows } = await base.pool.query('SELECT count(*)::int AS n FROM hub_app.oidc_payloads WHERE account_id = $1', [BOB.hub_user_id]);
    assert.equal(rows[0].n, 0, 'des sessions ou jetons du compte restent');
  });

  it('PKCE obligatoire en S256, prompt=login refusé, client inactif ou secret illisible refusé', async () => {
    const nav = navigateur(oidc.base);
    nav.pot.set('hub', 'a');
    const sans = await nav.aller(urlAutorisation({ clientId: CLIENT, redirect: REDIRECT, sansPkce: true, prompt: 'none' }));
    assert.equal(retourClient(sans, REDIRECT)?.error, 'invalid_request');
    const plain = new URL(urlAutorisation({ clientId: CLIENT, redirect: REDIRECT, defi: 'a'.repeat(43), prompt: 'none' }));
    plain.searchParams.set('code_challenge_method', 'plain');
    assert.equal(retourClient(await nav.aller(plain.href), REDIRECT)?.code, undefined);
    const login = await nav.aller(urlAutorisation({ clientId: CLIENT, redirect: REDIRECT, defi: pkce().defi, prompt: 'login' }));
    assert.equal(retourClient(login, REDIRECT)?.code, undefined);

    await inscrireClient(base.pool, { clientId: 'inactif', secret: SECRET_CLIENT, redirect: REDIRECT, actif: false });
    await inscrireClient(base.pool, { clientId: 'cle-autre', secret: SECRET_CLIENT, redirect: REDIRECT, cleSecret: 'un-autre-auth-secret-0123456789abcdef' });
    for (const clientId of ['inactif', 'cle-autre']) {
      const r = await nav.aller(urlAutorisation({ clientId, redirect: REDIRECT, defi: pkce().defi, prompt: 'none' }));
      assert.equal(r.status, 400, `${clientId} accepté`);
      assert.equal(retourClient(r, REDIRECT), null);
    }
    // Mauvais secret au jeton.
    const a = await autoriser(nav, { prompt: 'none' });
    const mauvais = await echangerCode(oidc.base, { clientId: CLIENT, secret: 'faux', code: a.retour.code, redirect: REDIRECT, verifieur: a.verifieur });
    assert.equal(mauvais.corps.error, 'invalid_client');
  });

  it('adaptateur : une ligne expirée n\'est jamais rendue et la tâche la purge à l\'écriture', async () => {
    const ad = creerAdaptateur({ pool: base.pool, schema: 'hub_app', cleClients: deriver('x'.repeat(32), INFO_CLIENTS), trousseau: lireTrousseau(JETONS_CLES), journal: { info() {}, warn() {} } });
    const M = ad.Adaptateur('AccessToken');
    await base.pool.query(`INSERT INTO hub_app.oidc_payloads (id, type, payload, expires_at) VALUES ('perime', 'AccessToken', '{}', now() - interval '1 minute')`);
    assert.equal(await M.find('perime'), undefined);
    await M.upsert('neuf', { grantId: 'g1', accountId: 'acc' }, 60);
    let n = 1;
    for (let i = 0; i < 50 && n; i += 1) {
      n = (await base.pool.query(`SELECT count(*)::int AS n FROM hub_app.oidc_payloads WHERE id = 'perime'`)).rows[0].n;
      if (n) await new Promise((ok) => setTimeout(ok, 50));
    }
    assert.equal(n, 0, 'ligne expirée non purgée');
    assert.deepEqual(await M.find('neuf'), { grantId: 'g1', accountId: 'acc' });
    await M.consume('neuf');
    assert.equal((await M.find('neuf')).consumed, true);
    await M.revokeByGrantId('g1');
    assert.equal(await M.find('neuf'), undefined);
  });
});

/** Les sessions OIDC enregistrées, cherchées par la valeur du cookie : la base n'en garde que l'empreinte (VER-290). */
async function sessions() {
  const { rows } = await base.pool.query(`SELECT id, account_id, expires_at FROM hub_app.oidc_payloads WHERE type = 'Session' AND (expires_at IS NULL OR expires_at > now())`);
  const parEmpreinte = new Map(rows.map((r) => [r.id, r]));
  const cle = (cookie) => empreinte(lireTrousseau(JETONS_CLES), cookie, 'oidc|Session');
  return { get: (c) => parEmpreinte.get(cle(c)), has: (c) => parEmpreinte.has(cle(c)), get size() { return parEmpreinte.size; }, values: () => parEmpreinte.values() };
}
const appelsSession = () => next.etat.appels.filter((a) => a.chemin === '/api/oidc/interne/session').length;

describe('crochet d\'alignement : invariants', () => {
  it('(1) pas de fixation : un compte n\'entre dans une session que sous un identifiant et un cookie NEUFS', async () => {
    const nav = navigateur(oidc.base);
    nav.pot.set('hub', 'a');
    assert.ok((await autoriser(nav, { prompt: 'none' })).retour?.code);
    const cA = nav.pot.get('veridian_oidc');
    assert.equal((await sessions()).get(cA)?.account_id, ALICE.hub_user_id);
    // Même compte : la session est reprise, pas refaite.
    assert.ok((await autoriser(nav, { prompt: 'none' })).retour?.code);
    assert.equal(nav.pot.get('veridian_oidc'), cA);

    // Autre compte au Hub : nouvel identifiant, l'ancien n'existe plus et n'a jamais porté B.
    nav.pot.set('hub', 'b');
    assert.ok((await autoriser(nav, { prompt: 'none' })).retour?.code);
    const cB = nav.pot.get('veridian_oidc');
    assert.notEqual(cB, cA);
    const apres = await sessions();
    assert.equal(apres.has(cA), false, 'l\'ancienne session survit');
    assert.equal(apres.get(cB)?.account_id, BOB.hub_user_id);

    // Cookie planté : un autre navigateur reçoit le cookie signé de la session de B, son Hub est Alice. La session plantée n'est
    // jamais reprise pour Alice : identifiant neuf.
    const victime = navigateur(oidc.base);
    victime.pot.set('veridian_oidc', cB);
    victime.pot.set('veridian_oidc.sig', nav.pot.get('veridian_oidc.sig'));
    victime.pot.set('hub', 'a');
    const r = await autoriser(victime, { prompt: 'none' });
    const jetons = await codeVersJetons(r);
    assert.equal((await verifierJwt(oidc.base, jetons.id_token)).charge.sub, ALICE.hub_user_id);
    const cV = victime.pot.get('veridian_oidc');
    assert.notEqual(cV, cB, 'la session plantée a été réutilisée pour un autre compte');
    const fin = await sessions();
    assert.equal(fin.get(cV)?.account_id, ALICE.hub_user_id);
    assert.notEqual(fin.get(cB)?.account_id, ALICE.hub_user_id);
  });

  it('(2) le crochet n\'agit qu\'à l\'autorisation ; pas connecté ou non prouvé : aucune session créée ni prolongée', async () => {
    const nav = navigateur(oidc.base);
    nav.pot.set('hub', 'a');
    const a = await autoriser(nav, { prompt: 'none' });
    const jetons = await codeVersJetons(a);
    const c = nav.pot.get('veridian_oidc');
    const avant = (await sessions()).get(c);
    const n = appelsSession();
    // Jeton, userinfo, fin de session (GET, sans confirmation) : ni verdict demandé au Hub, ni session touchée.
    assert.equal((await rafraichir(oidc.base, { clientId: CLIENT, secret: SECRET_CLIENT, refresh: jetons.refresh_token })).status, 200);
    const ui = await fetch(`${oidc.base}/oidc/me`, { headers: { authorization: `Bearer ${jetons.access_token}`, 'x-forwarded-proto': 'https', 'x-forwarded-host': 'app.veridian.site' } });
    assert.equal(ui.status, 200);
    assert.equal(appelsSession(), n, 'le Hub a été interrogé hors de /auth');
    assert.deepEqual((await sessions()).get(c), avant, 'la session a été touchée hors de /auth');
    // end_session (GET) : oidc-provider y pose son jeton de formulaire, le crochet n'y est pour rien : ni Hub, ni changement de compte.
    const fin = await nav.aller(`${EMETTEUR}/session/end?id_token_hint=${jetons.id_token}`);
    assert.equal(fin.status, 200);
    assert.equal(appelsSession(), n, 'le Hub a été interrogé par end_session');
    assert.equal((await sessions()).get(c)?.account_id, ALICE.hub_user_id);

    // Pas connecté, sans session : rien n'est créé (ni ligne, ni cookie), en prompt=none comme en interactif.
    const vierge = navigateur(oidc.base);
    const nb = (await sessions()).size;
    await autoriser(vierge, { prompt: 'none' });
    await autoriser(vierge);
    assert.equal((await sessions()).size, nb, 'une session est née sans compte');
    assert.equal(vierge.pot.has('veridian_oidc'), false);

    // Non prouvé, avec une session d'un autre compte : elle est détruite, aucune ne la remplace.
    nav.pot.set('hub', 'np');
    const { retour } = await autoriser(nav, { prompt: 'none' });
    assert.equal(retour?.error, 'interaction_required');
    const reste = await sessions();
    assert.equal(reste.has(c), false, 'la session survit à un verdict non prouvé');
    assert.equal(reste.size, nb - 1, 'une session est née pour un compte non prouvé');
    assert.ok(![...reste.values()].some((s) => s.account_id === NONPROUVE.hub_user_id));
  });

  it('(3) le compte de la session est toujours celui du verdict de la requête, jamais un paramètre ni un ancien cookie', async () => {
    const nav = navigateur(oidc.base);
    nav.pot.set('hub', 'a');
    const jetonsA = await codeVersJetons(await autoriser(nav, { prompt: 'none' }));
    nav.pot.set('hub', 'b');
    // L'app (ou un attaquant) nomme Alice par tous les moyens de la requête : login_hint, id_token_hint, le paramètre du crochet.
    const { verifieur, defi } = pkce();
    const u = new URL(urlAutorisation({ clientId: CLIENT, redirect: REDIRECT, defi, prompt: 'none' }));
    u.searchParams.set('login_hint', ALICE.hub_user_id);
    u.searchParams.set('id_token_hint', jetonsA.id_token);
    u.searchParams.set('veridian_alignement', ALICE.hub_user_id);
    const r = await nav.aller(u.href);
    const jetons = await codeVersJetons({ retour: retourClient(r, REDIRECT), verifieur });
    assert.equal((await verifierJwt(oidc.base, jetons.id_token)).charge.sub, BOB.hub_user_id);

    // Hub muet, ancienne session d'Alice dans le cookie : aucun code, pour personne.
    nav.pot.set('hub', 'a');
    await codeVersJetons(await autoriser(nav, { prompt: 'none' }));
    next.etat.mode = 'panne';
    try {
      const { retour } = await autoriser(nav, { prompt: 'none' });
      assert.equal(retour?.code, undefined, 'code émis sans verdict, sur la foi de l\'ancien cookie');
      assert.equal(retour?.error, 'temporarily_unavailable');
    } finally {
      next.etat.mode = 'normal';
    }
  });
});
