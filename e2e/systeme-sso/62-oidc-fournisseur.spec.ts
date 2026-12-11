/**
 * Le Hub fournisseur OIDC (VER-275, Robert 29/11 : « utiliser des choses standards […] du silent login » ; docs/OIDC-FOURNISSEUR.md,
 * « Preuves ») contre la prod, avec un client jetable inscrit puis retiré par le cas :
 * 1. discovery : issuer, S256, ES256, back-channel ;
 * 2. code + PKCE avec une session Hub, échange du code (client_secret_basic), id_token vérifié sur le JWKS : `sub` = hub_user_id ;
 * 3. `prompt=none` avec session : un code, sans écran ;
 * 4. `prompt=none` sans session : `login_required` rendu à l'app, jamais une page de connexion ;
 * 5. `prompt=none` d'un compte non prouvé : `interaction_required` (aucun lien vers une app sans adresse prouvée).
 * La redirection vers l'app se lit dans les requêtes du navigateur : l'adresse de retour n'a pas besoin d'exister.
 * Épreuve : `SSO_SABOTAGE=oidc-sub` attend un `sub` différent du hub_user_id : le cas doit échouer.
 */
import { createHash, randomBytes } from 'node:crypto';

import { expect, type BrowserContext } from '@playwright/test';
import { createRemoteJWKSet, jwtVerify } from 'jose';

import { HUB_URL } from './lib/cibles';
import { cas, NonAbouti } from './lib/etat';
import { admin, adminOk } from './lib/hub-admin';
import { contexteDe } from './lib/monde';
import { creerCompteNonProuve, creerCompteProuve } from './lib/parcours';

const ISSUER = `${HUB_URL}/oidc`;
const RETOUR = 'https://e2e-oidc.tests.veridian.site/cb';
const b64url = (b: Buffer) => b.toString('base64url');

/** Lance /oidc/auth dans le contexte et rend les paramètres reçus par l'adresse de retour (interceptée), ou l'adresse finale atteinte. */
async function autoriser(ctx: BrowserContext, clientId: string, extra: Record<string, string> = {}) {
  const verifieur = b64url(randomBytes(32));
  const etat = b64url(randomBytes(12));
  const q = new URLSearchParams({
    client_id: clientId,
    redirect_uri: RETOUR,
    response_type: 'code',
    scope: 'openid email profile',
    state: etat,
    nonce: b64url(randomBytes(12)),
    code_challenge: b64url(createHash('sha256').update(verifieur).digest()),
    code_challenge_method: 'S256',
    ...extra,
  });
  // L'interception (`route`) ne voit pas les sauts de redirection : le 303 de /oidc/auth vers l'adresse de retour se lit dans les
  // événements de requête, qui les voient (30/11 : le cas croyait n'avoir rien reçu alors que la session OIDC était ouverte).
  let recu: URL | null = null;
  const surRequete = (r: { url: () => string }) => {
    if (r.url().startsWith(RETOUR)) recu = new URL(r.url());
  };
  ctx.on('request', surRequete);
  const page = await ctx.newPage();
  await page.goto(`${ISSUER}/auth?${q}`, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
  await page.waitForURL((u) => u.origin === new URL(RETOUR).origin || /\/login|\/auth\/bounce\/error/.test(u.pathname), { timeout: 30_000 }).catch(() => undefined);
  for (let i = 0; i < 20 && !recu; i++) await page.waitForTimeout(250);
  const fin = new URL(page.url());
  await page.close();
  ctx.off('request', surRequete);
  const r = recu as URL | null;
  if (r && r.searchParams.get('state') !== etat) throw new Error('state rendu différent de celui envoyé');
  return { params: r?.searchParams ?? null, fin, verifieur };
}

cas(null, 'Hub fournisseur OIDC : code + PKCE, id_token vérifié (sub = hub_user_id), prompt=none silencieux, login_required, interaction_required', async ({ browser }) => {
  // 1. Discovery.
  const d = (await (await fetch(`${ISSUER}/.well-known/openid-configuration`)).json()) as Record<string, unknown>;
  expect(d.issuer).toBe(ISSUER);
  expect(d.code_challenge_methods_supported).toEqual(['S256']);
  expect(d.id_token_signing_alg_values_supported).toEqual(['ES256']);
  expect(d.backchannel_logout_supported).toBe(true);

  const cree = await adminOk<{ client: { client_id: string }; client_secret: string }>('POST', 'oidc-clients', { app: 'e2e-oidc', redirect_uris: [RETOUR] });
  const clientId = cree.client.client_id;
  const secret = cree.client_secret;
  try {
    const E = await creerCompteProuve(browser, 'oidc');
    if (!E.hubUserId) throw new NonAbouti('compte d\'essai sans hub_user_id');
    const ctx = await contexteDe(browser, E);
    try {
      // 2. Code + PKCE, échange, id_token sur le JWKS.
      const a = await autoriser(ctx, clientId);
      const code = a.params?.get('code');
      if (!code) throw new Error(`aucun code rendu (fin : ${a.fin.pathname}, erreur : ${a.params?.get('error') ?? '—'})`);
      const jeton = await fetch(String(d.token_endpoint), {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${Buffer.from(`${encodeURIComponent(clientId)}:${encodeURIComponent(secret)}`).toString('base64')}` },
        body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: RETOUR, code_verifier: a.verifieur }),
      });
      const j = (await jeton.json()) as { id_token?: string; error?: string };
      expect(jeton.status, `échange du code : ${j.error ?? ''}`).toBe(200);
      const { payload } = await jwtVerify(j.id_token!, createRemoteJWKSet(new URL(String(d.jwks_uri))), { issuer: ISSUER, audience: clientId, algorithms: ['ES256'] });
      const attendu = process.env.SSO_SABOTAGE === 'oidc-sub' ? 'autre' : E.hubUserId;
      expect(payload.sub, 'sub = hub_user_id').toBe(attendu);
      expect(String(payload.email).toLowerCase()).toBe(E.email.toLowerCase());

      // 3. prompt=none avec session : un code, sans écran.
      const s = await autoriser(ctx, clientId, { prompt: 'none' });
      expect(s.params?.get('code'), `prompt=none avec session (erreur : ${s.params?.get('error') ?? '—'})`).toBeTruthy();
    } finally {
      await ctx.close();
    }

    // 4. prompt=none sans session : login_required rendu à l'app.
    const nu = await browser.newContext();
    try {
      const n = await autoriser(nu, clientId, { prompt: 'none' });
      expect(n.params?.get('error'), `sans session, fin : ${n.fin.pathname}`).toBe('login_required');
    } finally {
      await nu.close();
    }

    // 5. Compte non prouvé : interaction_required, jamais un code.
    const N = await creerCompteNonProuve(browser, 'oidc-np');
    if (N.etat) {
      const cn = await contexteDe(browser, N);
      try {
        const r = await autoriser(cn, clientId, { prompt: 'none' });
        expect(r.params?.get('code'), 'aucun code pour une adresse non prouvée').toBeFalsy();
        expect(r.params?.get('error')).toBe('interaction_required');
      } finally {
        await cn.close();
      }
    }
    return `discovery, code + PKCE, id_token ES256 (sub = hub_user_id), prompt=none silencieux, login_required${N.etat ? ', interaction_required' : ''}`;
  } finally {
    await admin('DELETE', `oidc-clients?client_id=${encodeURIComponent(clientId)}`);
  }
}, { timeout: 300_000 });
