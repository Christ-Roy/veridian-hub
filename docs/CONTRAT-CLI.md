# Contrat CLI et jetons d'app Veridian (VER-282, VER-283)

Statut : **figé le 11/12/2026**. Ce qui suit est la référence pour les apps (Notifuse, Twenty, Prospection,
Analytics, Academy, Builder) et pour la CLI `veridian`. Une app ne doit pas en dévier sans l'écrire ici.

Le Hub reste le seul émetteur. Une app ne crée aucune clé : elle vérifie des JWT signés par le Hub.

## 1. Émetteur, clés, JWKS

| Élément | Valeur |
|---|---|
| `iss` | `https://app.veridian.site` (la valeur de `hubIssuer()` : `AUTH_URL` sans `/` final) |
| Algorithme | `ES256` uniquement |
| `kid` | celui de la JWK de `MCP_SIGNING_JWK` (`lib/mcp/identite.ts`), unique clé active |
| JWKS | `https://app.veridian.site/.well-known/jwks.json`, cache ≤ 1 h côté app |
| Horloge tolérée | 60 s : un `exp` dépassé de moins de 60 s est encore accepté, au-delà refusé ; un `iat` de plus de 60 s dans le futur est refusé |

Une app vérifie dans cet ordre : signature (JWKS, par `kid`), `iss`, `aud` (sa valeur exacte, voir §2),
`exp`, puis les claims de sujet (§4) et de portée (§5).

## 2. Audience par app (RFC 8693, `aud`)

Une valeur exacte par app. C'est la clé du registre `mcp_apps` (`app_key`), pas une URL.

| App | `aud` |
|---|---|
| Mail (Notifuse) | `notifuse` |
| CRM (Twenty) | `crm` |
| Prospection | `prospection` |
| Analytics | `analytics` |
| Academy | `academy` |
| Builder | `builder` |

Une audience absente du registre, ou coupée (`enabled = false`), est refusée par le Hub (`invalid_target`).
Attention : le JWT de la porte MCP (`docs/CONTRAT-MCP.md`) garde pour `aud` l'URL MCP de l'app. Le JWT
d'échange, lui, porte la clé courte ci-dessus. Une app qui accepte les deux vérifie l'une OU l'autre, jamais
un `aud` qui n'est pas le sien.

## 3. Jetons émis

| Jeton | Obtenu par | Durée | Forme |
|---|---|---|---|
| Accès personne (`mcpt_…`, opaque) | device flow ou code + PKCE (`docs/CONTRAT-MCP.md`) | 1 h | opaque, empreinte en base |
| Renouvellement personne (`mcpr_…`) | `refresh_token` | 30 j, rotation | opaque |
| Accès compte de service (`mcps_…`, opaque) | `client_credentials` | 1 h | opaque, empreinte en base |
| **JWT d'app** | `token-exchange` (RFC 8693) | **≤ 900 s** (15 min) | **JWT ES256** |

Le JWT d'app n'est JAMAIS émis sur `/api/mcp` : il ne sert qu'à appeler une app.
Le JWT d'app ne dépasse jamais la durée du jeton qui l'a produit.

## 4. Claims du JWT d'app

| Claim | Personne | Compte de service d'organisation | Compte de service plateforme |
|---|---|---|---|
| `iss` | `https://app.veridian.site` | idem | idem |
| `aud` | clé de l'app (§2) | idem | idem |
| `sub` | `hub_user_id` (UUID) | `id` du compte (UUID) | `id` du compte (UUID) |
| `iat`, `exp`, `jti` | oui, `jti` unique | idem | idem |
| `veridian_sujet` | `"personne"` | `"service"` | `"service"` |
| `veridian_org` | l'organisation VISÉE si demandée à l'échange (§7.3), sinon absent | `tenant_id` de l'organisation du compte | **absent** |
| `veridian_compte` | absent | `id` du compte | `id` du compte |
| `email`, `email_verified: true` | oui | **absents** | **absents** |
| `veridian_role` | `"admin_plateforme"` seulement, sinon **absent** | absent | absent |
| `orgs` | organisations prouvées (tableau, peut être vide) | absent | absent |
| `client_id` | client IA ou `veridian-cli` d'origine | `client_id` du compte | `client_id` du compte |
| `scope` | portées (§5), séparées par des espaces | idem | idem |

**Admin plateforme** : `veridian_role: "admin_plateforme"` n'est présent QUE si le Hub tient le compte pour
administrateur de plateforme au moment de l'émission. Source unique : `isPlatformAdminId(hub_user_id)`
(`lib/admin/liste-admins.ts`, liste `PLATFORM_ADMINS`, identifiants et jamais adresses), vérifié en base par
`administrateurDe` (`lib/admin/check-admin.ts`) : compte vivant, adresse prouvée, session à lui. Jamais déduit
d'un domaine d'adresse. Un compte de service n'est jamais admin plateforme : aucun claim `veridian_role`.

**Personne ou service** : une app lit `veridian_sujet`. Absent ou différent de `"personne"` et `"service"` : refus.
Un JWT `veridian_sujet: "service"` n'a jamais d'`email`. Une app ne déduit jamais qu'un sujet est une personne
parce qu'il a un `sub` UUID.

## 5. Portées

| Portée | Sens |
|---|---|
| `mcp` | appeler la porte MCP (personne seulement) |
| `apps:lecture:<app>` | lire l'app `<app>` (ex. `apps:lecture:notifuse`) |
| `apps:ecriture:<app>` | écrire dans l'app `<app>` |

- Une personne reçoit `apps:lecture:<app>` et `apps:ecriture:<app>` pour l'app demandée. L'app décide ensuite
  selon le rôle de la personne dans l'espace.
- Un compte de service ne reçoit que l'intersection entre ce qu'il DÉCLARE et ce qui est demandé.
  Une audience hors de ses portées est refusée (`invalid_scope`), jamais élargie.
- Un JWT dont la portée ne contient pas `apps:lecture:<app>` ni `apps:ecriture:<app>` pour SON `aud` : refus.
- Une écriture (`POST`, `PUT`, `DELETE`) exige `apps:ecriture:<app>`, une lecture `apps:lecture:<app>`.

## 6. Comptes de service

### 6.1 Compte d'organisation (VER-283)

- Créé et révoqué par un propriétaire ou un admin de l'organisation : `GET /api/organisations/comptes-service?tenant=<uuid>`,
  `POST /api/organisations/comptes-service` (corps JSON `{ tenant_id, nom, scopes }`), `DELETE /api/organisations/comptes-service/{id}?tenant=<uuid>`
  (session Hub). Le `tenant_id` est celui de l'organisation, jamais un paramètre libre.
- Compte plateforme : mêmes routes, sans `tenant` (`{ plateforme: true }` au POST, `?plateforme=1` au GET), administrateur de plateforme seulement.
- Sujet : le compte. Il ne voit jamais un espace hors de son organisation (`veridian_org`).
- Le secret est affiché UNE fois à la création. Stocké en empreinte seulement.
- Chaque création, révocation et émission de jeton écrit une ligne `audit_log`.

### 6.2 Compte de service plateforme

- Pour une app qui appelle le Hub ou une autre app, hors de toute organisation (HMAC Hub vers Mail, Mail vers Hub,
  ménage des espaces de staging, clés des tâches planifiées).
- Création RÉSERVÉE à l'administrateur de plateforme (§4), en API et en CLI d'administration. Un propriétaire
  d'organisation ne peut pas en créer.
- Pas de `veridian_org`. Portées déclarées comme pour §6.1, par app.

### 6.3 Échange et révocation

- Grant : `client_credentials` sur `POST /api/oauth/token`, avec `client_id` (identifiant du compte) et
  `client_secret` (comparé en temps constant à l'empreinte).
- Un compte révoqué ne reçoit plus de jeton, et ses jetons `mcps_` encore valides sont refusés à l'échange
  (le Hub relit `revokedAt` à chaque échange).

### 6.4 Porte MCP et administration

- `POST /api/mcp` accepte un jeton `mcps_`. Le compte est un appelant de type service : sujet `service:<id>`, aucun email,
  jamais présenté comme une personne. Son espace est uniquement son organisation (`veridian_org`) ; un compte plateforme
  n'a aucun espace. Ses outils sont ceux des apps de ses portées ; un outil qui écrit exige `apps:ecriture:<app>`.
  Un programme (`executer_programme`) lui est refusé.
- Le JWT présenté aux apps par la porte garde `aud` = l'URL MCP de l'app (comme `docs/CONTRAT-MCP.md`), sujet service,
  `veridian_sujet: "service"`, `veridian_compte`, `veridian_org` pour un compte d'organisation, et aucun `email`.
- Administration des comptes PLATEFORME (12/12, parente : identité machine des agents du bastion) : par la CLI admin existante,
  derrière le gardien unique `authenticateAdmin` et rien d'autre (aucune entrée `mcpt_` ajoutée au gardien).
  `GET|POST /api/admin/comptes-service` (corps `{ nom, scopes }`, compte toujours plateforme, aucun tenant accepté),
  `DELETE /api/admin/comptes-service/{id}`. CLI : `hub compte-service creer|lister|revoquer` ; `creer` range le secret dans
  `~/credentials/.all-creds.env` sans jamais l'afficher. La route web (session d'administrateur de plateforme) reste.

### 6.5 Jeton d'app d'un compte de service, et ses droits chez l'app

Chemin : `client_credentials` (§6.3) → jeton `mcps_` (1 h) → échange RFC 8693 sur `POST /api/oauth/token`
(`grant_type=urn:ietf:params:oauth:grant-type:token-exchange`, `subject_token=<mcps_>`,
`subject_token_type=urn:ietf:params:oauth:token-type:access_token`, `audience=<app>`) → JWT d'app.

Claims du JWT d'app (ES256, clés publiques `https://app.veridian.site/.well-known/jwks.json`) :

| Claim | Valeur |
|---|---|
| `iss` | `https://app.veridian.site` (staging : `https://hub.staging.veridian.site`, sa propre clé) |
| `aud` | l'app : `notifuse`, `crm`, `prospection`, `analytics`, `academy`… |
| `sub` | l'identifiant du compte (UUID nu, sans préfixe) |
| `veridian_sujet` | `"service"` (une personne a `"personne"`) : c'est LUI qui dit « compte de service » |
| `veridian_compte` | l'identifiant stable du compte (= `sub`) : la clé à journaliser |
| `veridian_org` | l'organisation, pour un compte d'organisation ; ABSENT pour un compte plateforme |
| `scope` | les portées de CETTE app : `apps:lecture:<app>`, `apps:ecriture:<app>` (le CRM vaut sous `crm` ou `twenty`) |
| `client_id`, `jti`, `iat`, `exp` | `exp` ≤ 15 min et jamais après le `mcps_` |
| absents | `email`, `email_verified`, `orgs`, `veridian_role` : un service n'est jamais présenté comme une personne |

Droits chez l'app (décision du Hub, 12/12, sur la reco de Mail) :
- Compte PLATEFORME (pas de `veridian_org`) : `apps:ecriture:<app>` ouvre les routes d'ADMINISTRATION de l'app (ce que
  la super-clé HMAC ouvrait : espaces, provisionnement, membres, ménage), `apps:lecture:<app>` leur lecture. JAMAIS les
  données d'un espace client, ni en lecture ni en écriture : pour agir chez un client, `hub open`, journalisé et borné.
  Sinon on recréerait la super-clé sous un autre nom.
- Compte d'ORGANISATION : administrateur d'espace (écriture) ou lecteur (lecture) sur les espaces de `veridian_org`
  seulement, jamais au-delà.
- L'app vérifie `iss`, `aud`, `exp` et la signature, refuse un `veridian_sujet` inconnu, et journalise chaque appel de
  service (`veridian_compte`, `jti`, route). Épreuve exigée : un jeton d'une autre audience, ou d'une portée de lecture sur
  une route qui écrit, est refusé.
- Staging : une app de staging n'accepte que l'émetteur de staging (`https://hub.staging.veridian.site`, Tailscale seulement,
  voir OIDC-FOURNISSEUR « Adresses »), la prod que celui de la prod (`iss` vérifié, jamais la seule signature). Le ménage de
  staging a donc son propre compte de service, créé sur le Hub de staging (`hub --env staging compte-service creer`). Un
  compte de la prod n'a aucun droit en staging, et réciproquement.
- Écran : Réglages de l'organisation, section « Comptes de service », réservée au propriétaire et aux administrateurs.

## 7. Device flow et CLI (VER-282)

- `POST /api/oauth/device_authorization` (client `veridian-cli`, public, sans secret) renvoie `device_code`,
  `user_code` (8 caractères sans 0, O, 1, I, affiché `XXXX-XXXX`), `verification_uri`
  (`https://app.veridian.site/oauth/device`), `verification_uri_complete`, `expires_in` 600, `interval` 5.
- Grant `urn:ietf:params:oauth:grant-type:device_code` : `authorization_pending`, `slow_down`, `access_denied`, `expired_token`.
- Limites (le code utilisateur ne fait que 40 bits) : 20 demandes par 10 min par IP ; 10 décisions par 10 min par personne
  ET 10 par 10 min par IP sur `/oauth/device`. Au-delà, la page dit combien attendre ; l'API rend 429.
- Échange pour une personne : une organisation PROUVÉE de la personne doit ouvrir l'app selon la règle « action »
  (`lib/tenant-apps/acces.ts`). Sinon `invalid_target`.
- Le jeton obtenu est un jeton `mcpt_` normal. Son renouvellement est celui de la porte MCP.

### 7.1 Cache de `veridian login`

- Fichier : `~/.config/veridian/credentials.json`, mode `600`. Jamais d'écriture sans `chmod 600`.
- Format (JSON, un seul objet) :

```json
{
  "hub": "https://app.veridian.site",
  "client_id": "veridian-cli",
  "access_token": "mcpt_…",
  "refresh_token": "mcpr_…",
  "access_expires_at": "2026-12-11T13:00:00.000Z",
  "scope": "veridian"
}
```

- `veridian logout` appelle `POST /api/oauth/revoke` (RFC 7009) puis efface le fichier.

### 7.2 Échange par app (RFC 8693)

`POST /api/oauth/token`, forme `application/x-www-form-urlencoded` :

| Champ | Valeur |
|---|---|
| `grant_type` | `urn:ietf:params:oauth:grant-type:token-exchange` |
| `subject_token` | `mcpt_…` (personne) ou `mcps_…` (compte de service) |
| `subject_token_type` | `urn:ietf:params:oauth:token-type:access_token` |
| `audience` | une clé d'app (§2) |
| `client_id` | le client d'origine du jeton sujet (pour une personne) |
| `veridian_org` | facultatif, personne : l'organisation visée (§7.3) |

Réponse : `{ access_token (JWT), issued_token_type: "urn:ietf:params:oauth:token-type:jwt", token_type: "Bearer", expires_in }`.

Règle d'accès d'une personne (13/12, `lib/tenant-apps/acces.ts`) : une organisation VIVANTE dont elle est propriétaire ou
membre ouvre une app si elle porte son module ou si son espace y est noté. Une coupure explicite ferme toujours ; une
organisation supprimée, suspendue ou écartée par la preuve ne compte pas. Refus : `invalid_target`, raison en clair.

### 7.3 Viser une organisation : `X-Veridian-Org` (décision de la parente, 13/12)

Une personne membre de plusieurs organisations dit laquelle elle vise. **L'en-tête standard de toutes les apps est
`X-Veridian-Org: <id d'organisation au Hub>`** (UUID, le `tenant_id` du Hub ; jamais un nom ni un slug d'app).

- **Côté Hub** : `veridian_org` à l'échange (§7.2). Le Hub refuse si CETTE organisation n'est pas vivante, ne compte pas la
  personne ou n'ouvre pas l'app ; sinon il signe `veridian_org` dans le JWT. Sans elle, aucun claim : l'espace par défaut.
- **Côté app** : sur un appel porteur d'un JWT de personne et de `X-Veridian-Org`, l'app REVÉRIFIE l'appartenance de `sub`
  à cette organisation (elle ne la croit jamais sur parole), puis agit dans l'espace de cette organisation. Si le JWT porte
  `veridian_org`, l'en-tête doit lui être égal (sinon 403). Sans en-tête : son espace par défaut, comme avant.
- **CLI** : `veridian jeton <app> --org <id|nom|slug>` (le nom se résout parmi SES organisations par `hub.mon_compte`, qui
  rend leur `id` ; un id part tel quel, le Hub tranche) imprime le jeton et rappelle l'en-tête à joindre ;
  `veridian <app> <outil> --org …` exécute dans cette organisation (porte MCP, `espace` = id). Sans `--org` : l'espace
  par défaut. Inconnue ou ambiguë : code 2 et la liste des siennes.
- **État** : Prospection l'honore (3355abb, appartenance revérifiée). Les autres apps : à l'implémenter (§8, point 7).
- **Preuve** : batterie, cas 77 (membre de l'organisation visée : jeton ; organisation dont on n'est pas membre : refus).

## 8. Ce que chaque app implémente

1. Vérifier le JWT (§1) : signature `ES256` via JWKS, `iss`, `aud` = sa clé, `exp` (+60 s).
2. Lire `veridian_sujet` (§4). Refuser toute valeur inconnue.
3. Vérifier les portées (§5) pour l'action demandée.
4. Pour une personne : retrouver l'utilisateur par `sub` (`hub_user_id`), jamais `users.id`. Inconnu : 401 `hub_user_unknown`.
5. Pour un service : pas d'utilisateur. Autoriser par portée et par `veridian_org` (un service d'organisation ne voit
   que son espace). Un compte plateforme n'a pas d'espace par défaut.
6. Remplacer la super-clé HMAC par ce JWT pour les appels de la CLI et des services. La signature HMAC v1 et v2
   reste en place pour les appels du Hub existants jusqu'à bascule mesurée (`lib/hmac/*`, hors de ce contrat).
7. Honorer `X-Veridian-Org` (§7.3) : appartenance revérifiée, égalité avec `veridian_org` s'il est signé, 403 sinon.

## 9. Preuve et garde

- Tests unitaires et de route : `__tests__/lib/mcp/`. Contrôle : `__tests__/contrat/` (un compte de service ne voit
  jamais un espace hors de son organisation).
- Un sabotage par grant : PKCE faux, code expiré, mauvais secret, audience étrangère, compte d'une autre organisation.

## 10. Comptes de sonde

Une sonde de prod (Academy, Mail `orphelins-e2e`…) se connecte avec un compte dédié, jamais avec celui d'une personne.

**Livré** :
- Portée `sonde`, RÉSERVÉE à un compte de service PLATEFORME (refus pour une organisation, `invalid_scope`). Sa création
  dépend du point ouvert du §6.4 (aucune route branchée).
- Garde d'adresse (`lib/mcp/sonde.ts`, `adresseSondeValide`) : une sonde n'a qu'une adresse `sonde-…@test.veridian.site`
  (préfixe `sonde-`, domaine exact, minuscules). Contrôle : `__tests__/contrat/comptes-sonde.test.ts`.

**Pas encore livré (à trancher avant de l'écrire)** :
- L'échange `mcps_` → cookie de session Hub (`requested_token_type=urn:veridian:token-type:session-sonde`) : il faut
  encoder une session Auth.js avec `AUTH_SECRET`, ce qui touche au secret de session. Et la création à la volée d'un compte
  `provisionne_max` sous `sonde-…@test.veridian.site` doit passer par le chemin de provisionnement du Hub.
- `veridian sonde session <adresse>` (impression du cookie), l'audit par session de sonde, et la classification « sonde »
  dans `hub reconcile` (aujourd'hui une sonde serait lue comme reste de test).
- Garde de contrat « aucune session de sonde hors du domaine » : à écrire avec l'échange, pas avant.

## 11. Kit agent (VER-285)

Le Hub sert une marche à suivre pour un agent : `https://app.veridian.site/llms.txt` (fichier `public/llms.txt`, autorisé
dans `app/robots.ts`). Un client colle la phrase « Installe le kit Veridian : lis https://app.veridian.site/llms.txt »
(onglet « Kit agent » de `/dashboard/ia`, `app/dashboard/ia/PanneauKit.tsx`).

**Commandes de la CLI (`public/cli/veridian.mjs`)** :

| Commande | Effet | Écrit |
|---|---|---|
| `veridian <app>` | liste les outils de l'app (`chercher_outils`, 10 au plus) | rien |
| `veridian <app> <outil> --help` | décrit l'outil (`decrire_outil`) | rien |
| `veridian <app> <outil> --cle val` ou `'{json}'` | exécute (`executer_outil`), imprime le JSON | rien |
| `veridian chercher <besoin>` | trouve un outil (`chercher_outils`) | rien |
| `veridian kit install` / `kit update` | idempotent, voir ci-dessous | fichiers listés ci-dessous |

Le jeton utilisé par les commandes d'outil est celui du cache de `login` (§7.1). Il n'est jamais écrit ailleurs.

**`veridian kit install` et `kit update`** (même traitement, relançable sans effet) :

- Exige une connexion (`veridian login`), sinon rien n'est écrit.
- `~/.agents/skills/veridian/SKILL.md` (entrée) et `~/.agents/skills/veridian-<app>/SKILL.md` par app ouverte au compte.
  Front-matter `name` et `description`. Un fichier n'est réécrit que si son contenu change. Une skill d'app fermée est
  retirée seulement si elle porte la marque générée par le kit.
- Aucun secret : ni jeton, ni préfixe `mcpt_`/`mcpr_` dans `~/.agents`. Contrôle : `__tests__/cli/veridian.test.mjs`.
- Harnais détectés par leur dossier (`~/.claude`, `~/.codex`, `~/.gemini`, `~/.cursor`) :

| Harnais | Skills | Config MCP | Source officielle (lue le 11/12/2026) |
|---|---|---|---|
| Claude Code | lien `~/.claude/skills/<nom>` vers `~/.agents/skills/<nom>` | `~/.claude.json`, clé `mcpServers.veridian` = `{type: "http", url}` | code.claude.com/docs/en/skills et /en/mcp. La clé racine `mcpServers` vient du format projet de la page MCP, appliquée à la portée utilisateur. |
| Codex | lues directement dans `~/.agents/skills` | `~/.codex/config.toml`, bloc `[mcp_servers.veridian]` avec `url` | learn.chatgpt.com/docs/build-skills ; learn.chatgpt.com/docs/extend/mcp?surface=cli |
| Gemini CLI | lues directement dans `~/.agents/skills` (alias de `~/.gemini/skills`) | `~/.gemini/settings.json`, `mcpServers.veridian` = `{httpUrl}` | geminicli.com/docs/cli/skills/ (30/04/2026) ; geminicli.com/docs/tools/mcp-server/ (08/12/2026) |
| Cursor | aucune | **aucune écriture** : la doc officielle redirige vers un autre domaine, non suivi | non vérifié |

- Fusion : seule la clé `veridian` est touchée, les autres serveurs et réglages sont gardés. Un fichier modifié est
  copié en `.bak` avant écriture ; un fichier déjà à jour n'est ni réécrit ni sauvegardé.
- Un JSON illisible fait échouer la commande sans rien écrire.
- Un bloc `[mcp_servers.veridian]` avec une autre adresse est laissé tel quel et signalé.

**Limite connue** : `chercher_outils` plafonne à 10 résultats sans besoin. Un kit ne liste donc que les 10 premiers outils
de chaque app. Une liste complète demande une évolution de la porte MCP (hors de ce périmètre).

**Preuve** : `node --test __tests__/cli/` (CLI avec fausse porte et faux HOME, et `llms.txt` : chaque commande citée existe
dans l'aide de la CLI). Composant : `__tests__/app/dashboard/ia-kit.test.tsx`.
