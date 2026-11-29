import assert from 'node:assert/strict';
import { createCipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { describe, it } from 'node:test';

import { chiffrerSecret, cleSignature, dechiffrerSecret, deriver, INFO_CLIENTS, INFO_INTERNE, signer, verifier } from '../cles.mjs';

const SECRET = 'secret-de-test-hub-oidc-0123456789abcdef';

describe('clés de hub-oidc', () => {
  it('HKDF : celle de la spec (AUTH_SECRET en UTF-8, sel vide, info, 32 octets), une clé par usage', () => {
    const attendue = Buffer.from(hkdfSync('sha256', Buffer.from(SECRET, 'utf8'), Buffer.alloc(0), 'veridian-oidc-interne', 32));
    assert.deepEqual(deriver(SECRET, INFO_INTERNE), attendue);
    assert.notDeepEqual(deriver(SECRET, INFO_INTERNE), deriver(SECRET, INFO_CLIENTS));
    assert.throws(() => deriver('', INFO_INTERNE));
  });

  it('signature interne : hex HMAC-SHA256(K, `${ts}.${corps}`), ±60 s, tout écart refusé', () => {
    const k = deriver(SECRET, INFO_INTERNE);
    const corps = '{"client_id":"x"}';
    const t = 1_764_400_000_000;
    const e = signer(k, corps, t);
    assert.equal(e['x-oidc-interne-ts'], String(t));
    assert.equal(e['x-oidc-interne-sig'], createHmac('sha256', k).update(`${t}.${corps}`).digest('hex'));
    assert.equal(verifier(k, corps, e['x-oidc-interne-ts'], e['x-oidc-interne-sig'], t + 59_000), true);
    assert.equal(verifier(k, corps, e['x-oidc-interne-ts'], e['x-oidc-interne-sig'], t + 61_000), false, 'hors fenêtre');
    assert.equal(verifier(k, corps, e['x-oidc-interne-ts'], e['x-oidc-interne-sig'], t - 61_000), false, 'futur');
    assert.equal(verifier(k, `${corps} `, e['x-oidc-interne-ts'], e['x-oidc-interne-sig'], t), false, 'corps changé');
    assert.equal(verifier(deriver(`${SECRET}!`, INFO_INTERNE), corps, e['x-oidc-interne-ts'], e['x-oidc-interne-sig'], t), false, 'autre clé');
    assert.equal(verifier(k, corps, undefined, e['x-oidc-interne-sig'], t), false);
    assert.equal(verifier(k, corps, e['x-oidc-interne-ts'], 'zz', t), false);
  });

  it('secret de client : base64url(iv 12).base64url(chiffré||tag), AES-256-GCM sans AAD, falsification refusée', () => {
    const k = deriver(SECRET, INFO_CLIENTS);
    const c = chiffrerSecret(k, 'mon-secret');
    assert.match(c, /^[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$/);
    assert.equal(dechiffrerSecret(k, c), 'mon-secret');
    // Le format écrit par le Hub (lib/oidc), reconstruit à la main.
    const iv = randomBytes(12);
    const ch = createCipheriv('aes-256-gcm', k, iv);
    const brut = Buffer.concat([ch.update('autre', 'utf8'), ch.final(), ch.getAuthTag()]);
    assert.equal(dechiffrerSecret(k, `${iv.toString('base64url')}.${brut.toString('base64url')}`), 'autre');
    const [a, b] = c.split('.');
    const bascule = Buffer.from(b, 'base64url'); bascule[0] ^= 1;
    assert.equal(dechiffrerSecret(k, `${a}.${bascule.toString('base64url')}`), null, 'chiffré falsifié');
    assert.equal(dechiffrerSecret(deriver(`${SECRET}!`, INFO_CLIENTS), c), null, 'autre clé');
    assert.equal(dechiffrerSecret(k, 'pas-un-chiffre'), null);
    assert.equal(dechiffrerSecret(k, null), null);
  });

  it('MCP_SIGNING_JWK : JSON ou base64, EC P-256 privée avec kid exigée', () => {
    const jwk = { kty: 'EC', crv: 'P-256', x: 'x', y: 'y', d: 'd', kid: 'k1' };
    assert.equal(cleSignature(JSON.stringify(jwk)).kid, 'k1');
    assert.equal(cleSignature(Buffer.from(JSON.stringify(jwk)).toString('base64')).alg, 'ES256');
    assert.throws(() => cleSignature(JSON.stringify({ ...jwk, d: undefined })));
    assert.throws(() => cleSignature(''));
  });
});
