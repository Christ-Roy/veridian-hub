import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { domaineIndice, effacerSessionHub, marquerFinSession, MORCEAUX_MAX, revoquerAuHub } from '../fin-session.mjs';

function faux() {
  const poses = [];
  return { poses, ctx: { cookies: { set: (nom, valeur, o) => poses.push({ nom, valeur, o }) } } };
}
const muet = { info() {}, warn() {} };

describe('fin de session OIDC : la session du Hub tombe aussi (cas 66-B)', () => {
  it('efface le cookie Auth.js du Hub, ses morceaux et l\'indice, sur les bons hôte et domaine', () => {
    const { poses, ctx } = faux();
    effacerSessionHub(ctx, { hubPublic: 'https://app.veridian.site', prod: true, journal: muet });
    const noms = poses.map((p) => p.nom);
    assert.ok(noms.includes('__Secure-authjs.session-token'));
    for (let i = 0; i < MORCEAUX_MAX; i++) assert.ok(noms.includes(`__Secure-authjs.session-token.${i}`));
    for (const p of poses) assert.equal(p.valeur, null, `${p.nom} doit être vidé`);
    const session = poses.find((p) => p.nom === '__Secure-authjs.session-token');
    assert.equal(session.o.domain, undefined, 'cookie de session : hôte seul, comme à la pose');
    assert.equal(session.o.path, '/');
    assert.equal(session.o.secure, true);
    const indice = poses.find((p) => p.nom === 'veridian-session-hint');
    assert.equal(indice.o.domain, '.veridian.site');
  });

  it('domaine de l\'indice : parent du Hub en prod et en staging, aucun en local', () => {
    assert.equal(domaineIndice('https://app.veridian.site'), '.veridian.site');
    assert.equal(domaineIndice('https://hub.staging.veridian.site'), '.staging.veridian.site');
    assert.equal(domaineIndice('http://localhost:3000'), undefined);
  });

  it('ne lève jamais : un échec d\'écriture de cookie laisse la déconnexion se finir', () => {
    const ctx = { cookies: { set() { throw new Error('cookie sécurisé sur connexion non chiffrée'); } } };
    assert.doesNotThrow(() => effacerSessionHub(ctx, { hubPublic: 'https://app.veridian.site', prod: true, journal: muet }));
  });
});

describe('fin de session OIDC : la session du Hub est révoquée CÔTÉ SERVEUR (12/12, cookie copié)', () => {
  const contexte = (cookie) => ({ state: {}, get: (n) => (n === 'cookie' ? cookie : '') });

  it('après une fin de session, le Hub reçoit le cookie tel quel, et la réponse attend sa révocation', async () => {
    const appels = [];
    const hub = { finSession: async (c) => { appels.push(c); return { etat: 'pas_connecte' }; } };
    const ctx = contexte('__Secure-authjs.session-token=abc');
    await revoquerAuHub(hub, muet)(ctx, async () => marquerFinSession(ctx));
    assert.deepEqual(appels, ['__Secure-authjs.session-token=abc']);
  });

  it('aucune fin de session : aucun appel au Hub', async () => {
    let appels = 0;
    const ctx = contexte('x=1');
    await revoquerAuHub({ finSession: async () => { appels++; } }, muet)(ctx, async () => {});
    assert.equal(appels, 0);
  });

  it('Hub injoignable : la déconnexion se finit sans lever', async () => {
    const ctx = contexte('x=1');
    await assert.doesNotReject(revoquerAuHub({ finSession: async () => { throw new Error('panne'); } }, muet)(ctx, async () => marquerFinSession(ctx)));
  });
});
