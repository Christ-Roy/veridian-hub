# Le Hub fournisseur OpenID Connect (VER-275)

Décision de Robert du 29/11/2026, ses mots : « on veut tout de suite être dans les clous et utiliser des choses standards […]
Il y a même du silent login […] c'est exactement ce que nous voulons. Et ça nous évite d'avoir quelque chose de non standard
qui plus tard pourrait nous embêter. J'ai l'impression que ça ressemble à de la dette technique. » et « je veux que 2
possibilités ». Règle : `SAAS-STANDARDS.md` §1.2, journal `CONTRAT-HUB.md` v1.10.

Deux voies pour une app, pas plus : l'OIDC du Hub (la cible), ou le rebond HMAC (§6bis.8) jusqu'à son passage. Les apps
passent une par une, chacune prouvée par la batterie avant qu'on coupe son rebond. Premier client : Analytics (better-auth
`genericOAuth`). Le côté client du Hub (`lib/federation`, le Hub qui se fédère aux fournisseurs des organisations) ne change pas.

## L'écran : un seul bouton, le domaine choisit la porte

Robert, 29/11 (vérifié par la parente dans la transcription) : « on devrait juste avoir, comme tous les autres, une option de connexion, se connecter avec SSO. Comme ça, si un client qui a une organisation décide de configurer autrement son SSO, il n'y aurait pas de 4e bouton […] Si c'est Veridian qui gère le SSO, on passe par Veridian. Si c'est un autre fournisseur tiers, dans ce cas-là, l'organisation fonctionne avec ce fournisseur tiers. »

- **Chez une app** : un seul bouton, libellé **« Se connecter »**, qui ouvre l'OIDC du Hub. Rien d'autre : ni mot de passe,
  ni Google, ni code local (sous réserve de la porte locale d'un compte non prouvé, §6bis.8.0.1 point 2). Une organisation
  qui change de fournisseur ne change aucun écran d'app.
- **Au Hub** : l'écran demande d'abord l'adresse. Le domaine choisit la porte (`POST /api/auth/methode`, lu sur le seul
  domaine, aucun compte lu) : le fournisseur de l'organisation s'il en a un (OIDC ou SAML, `lib/federation`), sinon la
  connexion Veridian (mot de passe, code, Google ou Microsoft pour les particuliers, One Tap).
- **Session ouverte** : `prompt=none`, aucun écran, ni au Hub ni chez l'app.

## Adresses (12/12, à jour)

| | Prod | Staging |
|---|---|---|
| Hub | `https://app.veridian.site` | `https://hub.staging.veridian.site` |
| Émetteur OIDC | `https://app.veridian.site/oidc` | `https://hub.staging.veridian.site/oidc` |
| Découverte | `…/oidc/.well-known/openid-configuration` | idem sous l'émetteur de staging |
| JWKS des JWT d'échange (§6.5 CONTRAT-CLI) | `https://app.veridian.site/.well-known/jwks.json` | `https://hub.staging.veridian.site/.well-known/jwks.json` |

- Le staging n'est joignable que par Tailscale (DNS sur une adresse 100.x, ingress `s2z-internal-only`) : runners et nœuds du parc,
  jamais Internet. Il s'endort (Sablier) : la première requête le réveille, compter jusqu'à une minute avant de conclure.
- `hub-lab.veridian.site` n'est PAS un staging : c'est une seconde adresse, interne, du Hub de PROD. Ne jamais s'en servir pour une épreuve.
- `app.staging.veridian.site` et `staging.app.veridian.site` n'existent pas (404).
- Chaque émetteur a sa clé : un jeton de staging ne vaut rien en prod, et réciproquement. Une app vérifie `iss`, pas la seule signature.
- Clients du staging : un client de staging se déclare sur le Hub de staging (`hub --env staging`), jamais en recopiant celui de la prod.
- Piège (CRM, 12/12) : le staging résout en adresse Tailscale (100.x) ; une garde anti-SSRF d'app refuse alors la découverte
  (« internal IP address not allowed »). Autoriser `hub.staging.veridian.site` SEUL, et en staging seulement (Twenty :
  `OUTBOUND_HTTP_ALLOWED_INTERNAL_HOSTS`), jamais toute la plage interne.

## Architecture

```
navigateur ──► Traefik ──► app.veridian.site/oidc/*  ──► tâche hub-oidc (oidc-provider, port oidc, même groupe stack)
                       └─► app.veridian.site/*        ──► tâche hub (Next.js, port 3000)
hub-oidc ──► http://127.0.0.1:3000/api/oidc/interne/* (réseau du groupe, jamais Traefik) : verdict de session, règles
hub-oidc ──► pg-saas, base hub, schéma hub_app : tables oidc_payloads, oidc_clients
```

- **Une règle, un endroit.** `oidc-provider` (panva) porte le protocole. Les règles d'identité (session du Hub, révocation par
  `authAt`, preuve d'adresse, organisations, connexion obligatoire) restent dans le code TypeScript du Hub, que la tâche
  `hub-oidc` interroge. Elle ne recopie aucune règle.
- **Émetteur** : `https://app.veridian.site/oidc` (discovery `…/oidc/.well-known/openid-configuration`). Le chemin évite toute
  collision avec le serveur OAuth du MCP (`/.well-known/oauth-authorization-server`, `/api/oauth/*`), qui ne change pas.
- **Image** : la même que le Hub. `oidc/serveur.mjs` et ses dépendances (`oidc-provider`, `pg`) sous `/opt/oidc`, comme
  `/opt/programme`. Tâche `hub-oidc` dans le groupe `stack` (bridge) : elle suit le Hub, deux copies, mise à jour roulante.
- **Clés** : jetons d'identité signés ES256 avec la clé existante `MCP_SIGNING_JWK` (même JWKS publié, kid inchangé) ; aucune
  rotation. Clés de cookies et de chiffrement dérivées d'`AUTH_SECRET` par HKDF-SHA256 (infos `veridian-oidc-cookies`,
  `veridian-oidc-interne`, `veridian-oidc-clients`) : aucune variable nouvelle dans `nomad/jobs/hub`. Conséquence assumée :
  changer `AUTH_SECRET` coupe aussi les sessions OIDC et oblige à réémettre les secrets des clients.

## Interface entre `hub-oidc` et Next (contrat interne, figé)

**Signature** : clé `K = HKDF-SHA256(AUTH_SECRET, sel vide, info "veridian-oidc-interne", 32 octets)`. En-têtes
`x-oidc-interne-ts` (ms, ±60 s) et `x-oidc-interne-sig` = hex HMAC-SHA256(K, `${ts}.${corps}`). Toute autre réponse que 200 :
la tâche `hub-oidc` refuse (fermé par défaut). Ces routes sont joignables de l'extérieur ; la signature les ferme.

`POST /api/oidc/interne/session`, en-tête `cookie` = celui du navigateur tel quel, corps `{"client_id":"<id>"}` :

```json
{ "connecte": false }
{ "connecte": true, "hub_user_id": "<uuid>", "email": "…", "email_verified": true, "nom": "…",
  "auth_time": 1764400000, "amr": ["pwd"], "orgs": [{ "id": "<tenant>", "nom": "…", "role": "owner|admin|member" }],
  "orgs_fermees": [{ "id": "<tenant>", "porte": "<slug ou alias>" }] }
```

Lue avec `auth()` du Hub : session révoquée (`authAt` < `sessions_valid_after`), emprunt (`impersonated`) ou compte supprimé =
`connecte: false`. `orgs_fermees` = `fermees(db, hubUserId, preuveDeSession(session))` ; `orgs` exclut les fermées.

`POST /api/oidc/interne/compte`, corps `{"hub_user_id":"<uuid>"}` : mêmes champs sans session (`findAccount` hors
navigateur : jeton rafraîchi, userinfo). `connecte` vaut alors `true` si le compte existe et n'est pas supprimé.

`POST /oidc-interne/deconnecter` (servi par `hub-oidc`, même signature, réseau du groupe seulement) corps
`{"hub_user_id":"<uuid>"}` : détruit ses sessions OIDC et envoie la déconnexion back-channel à chaque client qui en a une.
Appelé par le Hub à « se déconnecter partout », mot de passe changé, compte supprimé, suspension.

## Politique d'autorisation (dans `hub-oidc`)

À chaque `/oidc/auth` : verdict de session. Puis :

| Verdict | Interactif | `prompt=none` |
|---|---|---|
| pas connecté | redirection `/login?callbackUrl=<cette requête /oidc/auth>`, retour, fin sans écran | `login_required` |
| connecté, adresse non prouvée | redirection `/dashboard` (preuve, comme le rebond) | `interaction_required` |
| connecté, prouvé | fin d'interaction immédiate, **aucun écran** (pas d'écran de consentement : clients de première partie) | code émis, session OIDC alignée sur le compte du Hub |
| session OIDC d'un autre compte que le Hub | la session OIDC suit le Hub | idem |

Jetons : `sub` = `hub_user_id` ; scopes `openid email profile veridian` ; revendications `email`, `email_verified`, `name`,
`veridian_orgs` (= `orgs`, les fermées exclues), `auth_time`, `amr`, `sid`.
**`veridian_orgs` (12/12)** : toutes les organisations du compte, propriétaire ou membre, **sans ordre garanti** : aucune app ne prend
`orgs[0]` pour l'organisation par défaut (le Builder le faisait : l'espace d'un autre pouvait passer en tête). Choisir explicitement :
celle dont le compte est propriétaire (`role: owner`), sinon un choix de la personne. `role` est **facultatif** : absent pour un
simple membre tant que la porte du rôle (`ROLE_PORTE`) de son organisation est fermée ; ne jamais en déduire un rôle. Code d'autorisation à usage unique, PKCE S256
obligatoire, durée du code 60 s, jeton d'accès 10 min, id_token 10 min, refresh 30 jours glissants (rotation). Session OIDC
alignée sur la session du Hub (jamais plus longue : le verdict est relu à chaque autorisation).

## Stockage (migration Prisma, schéma `hub_app`, figé)

`oidc_payloads` (adaptateur d'`oidc-provider`, un modèle par `type`) : `id text`, `type text` (Session, AccessToken,
AuthorizationCode, RefreshToken, Grant, Interaction, ReplayDetection, …), `payload jsonb`, `grant_id text`, `user_code text`,
`uid text`, `account_id text`, `expires_at timestamptz`, `consumed_at timestamptz`, `created_at timestamptz default now()` ;
clé primaire `(type, id)` ; index sur `grant_id`, `uid`, `user_code`, `account_id`, `expires_at`. Les lignes expirées sont
purgées par la tâche `hub-oidc` elle-même (au plus une fois par heure, à l'occasion d'une écriture), jamais par un cron.

## Clients

Table `hub_app.oidc_clients` : `client_id`, secret chiffré au repos (AES-256-GCM, clé HKDF `veridian-oidc-clients`), `app`,
`redirect_uris[]`, `post_logout_redirect_uris[]`, `backchannel_logout_uri`, `actif`, dates. Inscrits par l'admin seulement :
`POST /api/admin/oidc-clients` et `hub oidc-client add|list|disable|rotate`. Aucune inscription dynamique. Le secret n'est
montré qu'une fois, à la création ou à la rotation.

## Preuves

- Unitaires : signature interne (vue échouer), verdict (révoqué, emprunt, non prouvé, fermées), politique, chiffrement des
  secrets, adaptateur.
- Batterie, cas 62 : client OIDC jetable (inscrit puis retiré par la batterie) contre la prod : discovery ; code + PKCE ;
  `prompt=none` avec session Hub → code sans écran ; sans session → `login_required` ; non prouvé → `interaction_required` ;
  id_token vérifié sur le JWKS (`sub` = hub_user_id) ; déconnexion back-channel reçue.
- Analytics en prod : parcours navigateur, connexion silencieuse comprise, captures.
