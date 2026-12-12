/**
 * Configuration d'oidc-provider pour le Hub (docs/OIDC-FOURNISSEUR.md). Code + PKCE S256 obligatoire, `prompt=none`, fin de
 * session, déconnexion back-channel, userinfo, révocation, jeton rafraîchi tourné à chaque usage. Ni inscription dynamique, ni
 * écrans de démonstration, ni écran de consentement (clients de première partie).
 */
import Provider from 'oidc-provider';

import { effacerSessionHub, marquerFinSession, revoquerAuHub } from './fin-session.mjs';
import { creerPolitique } from './politique.mjs';

const MINUTE = 60;
const JOUR = 24 * 60 * MINUTE;

export const DUREES = {
  AuthorizationCode: 60,
  AccessToken: 10 * MINUTE,
  IdToken: 10 * MINUTE,
  // Glissant : chaque rotation repart pour 30 jours. Le jeton meurt avec la session OIDC (aucune portée offline_access), et la
  // session suit celle du Hub, relue à chaque autorisation.
  RefreshToken: 30 * JOUR,
  Session: 30 * JOUR,
  Grant: 30 * JOUR,
  Interaction: 10 * MINUTE,
};

const echapper = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page(titre, corps) {
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${echapper(titre)}</title>
<style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;color:#1c1917;background:#fafaf9}
button{font:inherit;padding:.5rem 1rem;border-radius:.375rem;border:1px solid #a8a29e;background:#fff;cursor:pointer}</style></head>
<body>${corps}</body></html>`;
}

/**
 * `fetchSortant` : seulement pour les essais (récepteur back-channel sur 127.0.0.1). En service, le `fetch` d'oidc-provider garde sa
 * protection SSRF (aucun envoi vers une adresse privée ou de bouclage).
 */
export function creerFournisseur({ emetteur, hubPublic, jwk, clesCookies, adaptateur, hub, journal = console, fetchSortant }) {
  const politique = creerPolitique({ hub, emetteur, hubPublic, adaptateur, journal });

  const provider = new Provider(emetteur, {
    adapter: adaptateur.Adaptateur,
    ...(fetchSortant ? { fetch: fetchSortant } : {}),
    findAccount: politique.findAccount,
    loadExistingGrant: politique.loadExistingGrant,
    extraParams: { veridian_alignement: politique.aligner },
    interactions: { policy: politique.politique, url: politique.urlInteraction },
    jwks: { keys: [jwk] },
    cookies: {
      names: { session: 'veridian_oidc', interaction: 'veridian_oidc_interaction', resume: 'veridian_oidc_reprise' },
      keys: clesCookies,
      long: { httpOnly: true, sameSite: 'lax', path: '/oidc' },
      short: { httpOnly: true, sameSite: 'lax' },
    },
    scopes: ['openid', 'email', 'profile', 'veridian'],
    claims: {
      acr: null,
      sid: null,
      auth_time: null,
      amr: null,
      iss: null,
      // amr suit sub : émis dans le jeton d'identité seulement si le Hub l'a donné (session ouverte par un fournisseur d'organisation).
      openid: ['sub', 'amr'],
      email: ['email', 'email_verified'],
      profile: ['name'],
      veridian: ['veridian_orgs'],
    },
    // Les revendications des portées vont aussi dans le jeton d'identité : un client qui ne lit pas userinfo a tout.
    conformIdTokenClaims: false,
    responseTypes: ['code'],
    subjectTypes: ['public'],
    pkce: { required: () => true },
    clientDefaults: {
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'client_secret_basic',
      id_token_signed_response_alg: 'ES256',
    },
    clientAuthMethods: ['client_secret_basic'],
    enabledJWA: {
      idTokenSigningAlgValues: ['ES256'],
      userinfoSigningAlgValues: ['ES256'],
      introspectionSigningAlgValues: ['ES256'],
      authorizationSigningAlgValues: ['ES256'],
    },
    issueRefreshToken: (ctx, client) => client.grantTypeAllowed('refresh_token'),
    rotateRefreshToken: true,
    ttl: Object.fromEntries(Object.entries(DUREES).map(([k, v]) => [k, () => v])),
    clientBasedCORS: () => false,
    features: {
      devInteractions: { enabled: false },
      registration: { enabled: false },
      introspection: { enabled: false },
      revocation: { enabled: true },
      userinfo: { enabled: true },
      backchannelLogout: { enabled: true },
      pushedAuthorizationRequests: { enabled: false },
      resourceIndicators: { enabled: false },
      dPoP: { enabled: false },
      rpInitiatedLogout: {
        enabled: true,
        // Pas d'écran : avec un id_token_hint (déconnexion demandée par l'app elle-même), le formulaire part seul ; sans, un bouton.
        async logoutSource(ctx, form) {
          // `form` est le formulaire d'oidc-provider (id op.logoutForm, jeton xsrf) ; `logout=yes` y est ajouté pour l'envoi seul.
          const formulaire = form.replace('<form ', '<form hidden ').replace('</form>', '<input type="hidden" name="logout" value="yes"></form>');
          ctx.body = page('Déconnexion', ctx.oidc.params.id_token_hint
            ? `${formulaire}<p>Déconnexion…</p><script>document.getElementById('op.logoutForm').submit()</script><noscript><button form="op.logoutForm">Se déconnecter</button></noscript>`
            : `${formulaire}<p>Se déconnecter des applications Veridian ?</p><button autofocus form="op.logoutForm">Se déconnecter</button>`);
        },
        async postLogoutSuccessSource(ctx) {
          ctx.body = page('Déconnecté', `<p>Vous êtes déconnecté.</p><p><a href="${echapper(hubPublic)}">Retour à Veridian</a></p>`);
        },
      },
    },
    async renderError(ctx, out) {
      ctx.type = 'html';
      ctx.body = page('Connexion impossible', `<p>La connexion n'a pas pu aboutir (${echapper(out.error ?? 'erreur')}).</p>
<p><a href="${echapper(hubPublic)}">Retour à Veridian</a></p>`);
    },
  });
  provider.proxy = true;

  provider.on('server_error', (ctx, err) => journal.error(`[oidc][erreur] ${ctx?.oidc?.route ?? '-'} : ${err?.message}`));
  provider.on('authorization.error', (ctx, err) => journal.info?.(`[oidc][autorisation][refus] ${err?.error ?? err?.message} ${err?.error_detail ?? ''}`));
  provider.on('grant.error', (ctx, err) => journal.info?.(`[oidc][jeton][refus] ${err?.error ?? err?.message} ${err?.error_detail ?? ''}`));
  provider.on('backchannel.error', (ctx, err, client) => journal.warn(`[oidc][backchannel][echec] client=${client?.clientId} : ${err?.message}`));
  // Se déconnecter depuis une app coupe aussi la session du Hub (oidc/fin-session.mjs, cas 66-B).
  provider.on('end_session.success', (ctx) => {
    marquerFinSession(ctx);
    effacerSessionHub(ctx, { hubPublic, journal });
  });
  // …et la révoque côté serveur : une copie du cookie ailleurs ne vaut plus rien (12/12).
  provider.use(revoquerAuHub(hub, journal));

  // Seul écran d'interaction de hub-oidc : le Hub n'a pas rendu de verdict, l'autorisation se termine en erreur chez le client.
  provider.use(async (ctx, next) => {
    const m = /^\/interaction\/([\w-]{8,64})$/.exec(ctx.path);
    if (!m) return next();
    try {
      await provider.interactionFinished(ctx.req, ctx.res, {
        error: 'temporarily_unavailable',
        error_description: 'le Hub ne répond pas, réessayez',
      }, { mergeWithLastSubmission: false });
      ctx.respond = false;
    } catch {
      ctx.status = 400;
      ctx.type = 'html';
      ctx.body = page('Connexion expirée', `<p>Cette demande de connexion a expiré.</p><p><a href="${echapper(hubPublic)}">Retour à Veridian</a></p>`);
    }
  });

  return { provider, politique };
}
