/**
 * Politique d'autorisation de hub-oidc (docs/OIDC-FOURNISSEUR.md, « Politique »). Le verdict vient du Hub, la tâche ne décide rien
 * d'autre que d'y aligner la session OIDC.
 *
 * LE POINT DUR, `prompt=none` au premier passage (session du Hub, aucune session OIDC) : oidc-provider charge le compte depuis la
 * session OIDC (`loadAccount`) AVANT la politique, et `prompt=none` sans compte sort en `login_required` sans jamais appeler de code
 * à nous. La session doit donc être alignée sur le Hub avant `loadAccount`. Le seul crochet PUBLIC qui tourne à ce moment, avec la
 * requête, la session et le client déjà chargés, est le validateur d'un paramètre d'`extraParams` : la documentation d'oidc-provider
 * dit qu'il est appelé à chaque requête d'autorisation, paramètre présent ou non (pour imposer ou poser une valeur par défaut). Notre
 * validateur (`aligner`) ne valide rien : il lit le verdict du Hub et y aligne la session par ses méthodes publiques
 * (`loginAccount`, `resetIdentifier`, `destroy`). Ensuite tout suit le chemin normal d'oidc-provider : compte, autorisation, politique,
 * code. Aucun écran, aucun aller-retour de plus, aucune API interne. Invariants éprouvés : test « crochet d'alignement : invariants ».
 *
 *   verdict                          session OIDC                          puis
 *   connecté, adresse prouvée        reprise si même compte, sinon NEUVE   code émis, sans écran
 *   même chose, autre compte         l'ancienne détruite (back-channel),   idem : la session suit le Hub
 *                                    une neuve (nouvel identifiant)
 *   pas connecté / non prouvé        détruite si elle existait, aucune     login_required / interaction_required (prompt=none),
 *                                    créée
 *                                                                          /login?callbackUrl=… ou /dashboard (interactif)
 *   Hub muet ou hors contrat         laissée telle quelle                  refus temporarily_unavailable (fermé par défaut)
 */
import { randomBytes } from 'node:crypto';

import { interactionPolicy } from 'oidc-provider';

const { Prompt, Check } = interactionPolicy;

const maintenant = () => Math.floor(Date.now() / 1000);

export function creerPolitique({ hub, emetteur, hubPublic, adaptateur, journal = console }) {
  /** Verdict du Hub pour la requête en cours (un appel par autorisation). */
  const verdicts = new WeakMap();
  const verdict = (ctx) => verdicts.get(ctx) ?? { etat: 'indisponible' };
  const prouve = (v) => v.etat === 'connecte' && v.compte.email_verified === true;

  /**
   * Ferme les autorisations d'une session OIDC : déconnexion back-channel à chaque client qui en a une, autorisations et jetons
   * révoqués. Les échecs d'envoi sont journalisés, jamais bloquants.
   */
  async function deconnecterClients(provider, accountId, entrees) {
    let envoyees = 0;
    await Promise.allSettled(entrees.map(async ({ clientId, sid, grantId }) => {
      if (grantId) await adaptateur.revoquerAutorisation(grantId).catch((e) => journal.warn(`[oidc][revocation] ${e.message}`));
      const client = await provider.Client.find(clientId).catch(() => undefined);
      if (!client?.backchannelLogoutUri) return;
      try {
        await client.backchannelLogout(accountId, sid);
        envoyees += 1;
        journal.info?.(`[oidc][backchannel][envoye] client=${clientId}`);
      } catch (e) {
        journal.warn(`[oidc][backchannel][echec] client=${clientId} : ${e.message}`);
      }
    }));
    return envoyees;
  }

  /** Vide la session de la requête (compte, autorisations) et rend ce qu'il faut prévenir. */
  function vider(session) {
    const entrees = Object.entries(session.authorizations ?? {}).map(([clientId, a]) => ({ clientId, sid: a?.sid, grantId: a?.grantId }));
    for (const k of ['accountId', 'loginTs', 'amr', 'acr', 'authorizations', 'transient']) delete session[k];
    return entrees;
  }

  /**
   * Validateur d'`extraParams`, crochet d'alignement : aligne la session OIDC sur le verdict du Hub, avant `loadAccount`.
   * POURQUOI ICI : seul crochet public d'oidc-provider qui tourne à chaque /auth, session et client chargés, AVANT le compte (le
   *   `prompt=none` du premier passage n'atteint jamais la politique sans compte). Il n'est appelé que sur la route `authorization`.
   * CE QU'IL GARANTIT : (1) un compte n'entre dans une session que sous un identifiant NEUF (jamais de fixation) ; (2) pas connecté ou
   *   non prouvé : la session existante est détruite, aucune n'est créée ni prolongée ; (3) le compte est celui du verdict, rien d'autre.
   */
  async function aligner(ctx) {
    const { oidc } = ctx;
    if (oidc.route !== 'authorization' || verdicts.has(ctx)) return;
    const v = await hub.session(ctx.get('cookie'), oidc.client.clientId);
    verdicts.set(ctx, v);
    // Hub muet : rien ne change ici, la politique refuse (temporarily_unavailable), aucun code pour l'ancien compte.
    if (v.etat === 'indisponible') return;
    const s = oidc.session;
    const compte = prouve(v) ? v.compte : null;
    if (!compte) {
      if (!s.accountId) return;
      const ancien = s.accountId;
      const entrees = vider(s);
      await s.destroy();
      await deconnecterClients(oidc.provider, ancien, entrees);
      journal.info?.(`[oidc][session][finie] motif=hub clients=${entrees.length}`);
      return;
    }
    if (s.accountId !== compte.hub_user_id) {
      const ancien = s.accountId;
      const entrees = vider(s);
      // Identifiant neuf (jti, uid, donc cookie) : l'ancien, s'il existait, est détruit à l'enregistrement de fin de requête.
      s.uid = randomBytes(16).toString('base64url');
      s.resetIdentifier();
      if (ancien) {
        await deconnecterClients(oidc.provider, ancien, entrees);
        journal.info?.(`[oidc][session][finie] motif=autre_compte clients=${entrees.length}`);
      }
    }
    s.loginAccount({
      accountId: compte.hub_user_id,
      loginTs: compte.auth_time ?? s.loginTs ?? maintenant(),
      amr: compte.amr.length ? compte.amr : undefined,
    });
  }

  const politique = [
    // Non demandable : `prompt=login` serait une boucle (le Hub, déjà connecté, renverrait aussitôt ici) ; il est refusé
    // (invalid_request). Seul `prompt=none` est offert. Les vérifications sont lues dans l'ordre : la première vraie donne l'erreur.
    new Prompt({ name: 'login', requestable: false },
      new Check('hub_indisponible', "le Hub n'a pas rendu de verdict", 'temporarily_unavailable',
        (ctx) => verdict(ctx).etat === 'indisponible'),
      new Check('hub_adresse_non_prouvee', "l'adresse du compte n'est pas prouvée", 'interaction_required',
        (ctx) => verdict(ctx).etat === 'connecte' && !prouve(verdict(ctx))),
      new Check('hub_pas_connecte', 'aucune session du Hub', 'login_required',
        (ctx) => !prouve(verdict(ctx)) || ctx.oidc.session.accountId !== verdict(ctx).compte.hub_user_id),
    ),
  ];

  /** Où envoyer le navigateur quand une interaction est nécessaire (jamais un écran de hub-oidc). */
  function urlInteraction(ctx, interaction) {
    const raisons = interaction.prompt.reasons;
    if (raisons.includes('hub_indisponible')) return `${new URL(emetteur).pathname}/interaction/${interaction.uid}`;
    if (raisons.includes('hub_adresse_non_prouvee')) return `${hubPublic}/dashboard`;
    // Chemin relatif (un seul « / » en tête) : /login n'accepte que ceux-là (lib/auth/safe-callback.ts, toute URL absolue y est refusée).
    const retour = new URL(`${emetteur}/auth`);
    for (const [k, val] of Object.entries(interaction.params)) if (typeof val === 'string') retour.searchParams.set(k, val);
    return `${hubPublic}/login?callbackUrl=${encodeURIComponent(`${retour.pathname}${retour.search}`)}`;
  }

  /** Le compte vu d'oidc-provider : `sub` et les revendications des portées. Jamais un compte dont l'adresse n'est pas prouvée. */
  function compteOidc(sub, compte) {
    if (compte.hub_user_id !== sub || !compte.email_verified) return undefined;
    return {
      accountId: sub,
      async claims() {
        return {
          sub,
          email: compte.email,
          email_verified: compte.email_verified,
          ...(compte.nom ? { name: compte.nom } : {}),
          veridian_orgs: compte.orgs,
        };
      },
    };
  }

  /** Le compte : à l'autorisation, le verdict de la requête et lui seul ; ailleurs (jeton rafraîchi, userinfo), l'interface `compte`. */
  async function findAccount(ctx, sub) {
    const v = ctx && verdicts.get(ctx);
    // À l'autorisation, le verdict de la requête fait seul foi (invariant 3) : un autre compte, ou pas de verdict utile, = aucun compte.
    if (v) return v.etat === 'connecte' && v.compte.hub_user_id === sub ? compteOidc(sub, v.compte) : undefined;
    const r = await hub.compte(sub);
    if (r.etat === 'pas_connecte') return undefined;
    // Hub muet : erreur serveur (le client réessaie), jamais un jeton, jamais un refus définitif qui détruirait la session de l'app.
    if (r.etat !== 'connecte') throw new Error('verdict du Hub indisponible');
    return compteOidc(sub, r.compte);
  }

  /** Clients de première partie : l'autorisation est accordée sans écran, pour toutes les portées offertes. */
  async function loadExistingGrant(ctx) {
    const { oidc } = ctx;
    const accountId = oidc.session.accountId;
    const clientId = oidc.client.clientId;
    const id = oidc.session.grantIdFor(clientId);
    let grant = id ? await oidc.provider.Grant.find(id) : undefined;
    if (grant && (grant.accountId !== accountId || grant.clientId !== clientId)) grant = undefined;
    grant ??= new oidc.provider.Grant({ accountId, clientId });
    grant.addOIDCScope('openid email profile veridian');
    await grant.save();
    return grant;
  }

  return { aligner, politique, urlInteraction, findAccount, loadExistingGrant, deconnecterClients, verdict };
}
