# Hub : référence d'API et des deux CLI

> Généré par `python3 scripts/ci/api-reference.py --ecrire` depuis le code (routes, registres des deux CLI, outils de la porte MCP,
> `cli/exemptions.tsv`). Ne pas éditer à la main : le push est refusé si ce fichier diffère de ce que l'on régénère.

**237 routes** : 99 par une commande, 81 écran, 57 machine, **0 à couvrir** (dette du 15/12/2026, ne fait que baisser).

## Deux CLI

| | `hub` (Veridian, admin) | `veridian` (client) |
|---|---|---|
| Qui | l'opérateur Veridian, sur le bastion | une personne, un script ou son IA, sur sa machine |
| Où vit le code | `cli/hub` (Python) ; `~/.claude/skills/hub-admin/bin/hub` le lance | `public/cli/veridian.mjs`, servi à `/cli/veridian.mjs` |
| Authentification | `x-admin-secret` lu dans `~/credentials` | `veridian login` (device flow), jeton rangé en 600 |
| Portée | toute la plateforme | ses organisations, selon son rôle ; les apps par la porte MCP |
| Refus | — | aucune route d'administration n'est citée (le garde refuse le push) |

Installer le client : `mkdir -p ~/.local/bin && curl -fsSL https://app.veridian.site/cli/veridian.mjs -o ~/.local/bin/veridian && chmod +x ~/.local/bin/veridian`.
Codes de sortie des deux : 0 fait, 1 refusé, 2 erreur ou non abouti.

## Commandes `hub`

| Commande | Ce qu'elle fait | Routes |
|---|---|---|
| `hub admin-partout` | administrateurs de plateforme posés ADMIN dans les espaces Mail d'un client (jamais propriétaire) | `GET /api/admin/list-tenants`<br>`POST /api/admin/users-lookup`<br>`POST /api/admin/tenants/[id]/admins-plateforme` |
| `hub alerte-test` | éprouve le chemin d'alerte du Hub (info : ne réveille personne ; --critique --confirm : mail d'urgence libellé ESSAI) | `POST /api/admin/alerte-test` |
| `hub app-access` | active/coupe l'accès UI à une app gated | `POST /api/admin/tenants/app-access` |
| `hub appliquer` | organisation as code : un fichier YAML ou JSON par client (responsable, organisation, marque, membres, une section par app passée à <app>-admin appliquer) ; rejouable ; 0 fait, 1 en partie ou refusé, 2 erreur | `POST /api/admin/users-lookup`<br>`POST /api/admin/users/create`<br>`GET /api/admin/organisations/[id]`<br>`PUT /api/admin/organisations/[id]`<br>`POST /api/admin/organisations/[id]/membres` |
| `hub audit` | journal d'audit admin | `GET /api/admin/audit-log` |
| `hub billing-state` | état billing consolidé d'une app (read-only) | `POST /api/admin/tenant-billing-state` |
| `hub compte-service` | comptes de service PLATEFORME (VER-283) : creer (secret rangé au coffre, jamais affiché), lister, revoquer, run (jeton passé à une commande, jamais écrit) | `GET /api/admin/comptes-service`<br>`POST /api/admin/comptes-service`<br>`DELETE /api/admin/comptes-service/[id]`<br>`POST /api/oauth/token` |
| `hub comptes` | comptes provisionnés : liste (lecture seule) et migration vers provisionne_max | `GET /api/admin/comptes-provisionnes`<br>`POST /api/admin/comptes-provisionnes`<br>`GET /api/admin/comptes-sans-preuve` |
| `hub connecteur` | connexions extérieures (docs/CONNECTEURS.md) : lister ; sonder ou desinscrire (--confirm, écrit chez le service) | `GET /api/admin/connecteurs`<br>`POST /api/admin/connecteurs`<br>`DELETE /api/admin/connecteurs` |
| `hub couverture` | doc des apps centralisée au Hub : le registre de couverture de chaque app (<app>-admin __couverture), agrégé ; 0 toutes, 1 une app sans registre (nommée), 2 illisible | — |
| `hub crm-retraits` | retraits du CRM retenus par le fusible (VER-203) : liste ou --rejouer <hub_user_id> | `GET /api/admin/crm-retraits`<br>`POST /api/admin/crm-retraits` |
| `hub delete-tenant` | supprime le tenant Hub (exige --confirm) | `DELETE /api/admin/delete-tenant` |
| `hub doctor` | self-test Hub + secret admin | `GET /api/health`<br>`GET /api/admin/list-tenants` |
| `hub espace-vide` | retire l'espace personnel VIDE d'un compte d'organisation (essai sans --appliquer ; 0/1/2) | `POST /api/admin/users-lookup`<br>`DELETE /api/admin/tenants/[id]` |
| `hub grant-plan` | alias legacy (prospection, par email) | `POST /api/admin/grant-plan` |
| `hub ia` | Mon IA : ranger une clé d'IA au coffre du Hub (lue dans ~/credentials, jamais en argument) | `GET /api/admin/ia/atelier`<br>`POST /api/admin/ia/atelier`<br>`GET /api/admin/ia/branchement`<br>`POST /api/admin/ia/branchement`<br>`DELETE /api/admin/ia/branchement` |
| `hub impersonate` | liens autologin cross-app (JSON brut, scripting) | `POST /api/admin/impersonate` |
| `hub invite` | génère/renouvelle un lien durable de première connexion | `POST /api/admin/onboarding/invite` |
| `hub ip-vue` | l'adresse IP que le Hub retient pour cet appel (lecture seule) | `GET /api/admin/ip-vue` |
| `hub jetons` | jetons OAuth chiffrés au repos (VER-290) : etat (0/1/2) ou tourner (rechiffrer sous la clé en tête) | `GET /api/admin/jetons`<br>`POST /api/admin/jetons` |
| `hub liaisons` | liaisons entre apps d'une organisation : qui a réglé (lecture seule) | `GET /api/admin/tenants/[id]/liaisons` |
| `hub link` | lie un tenant externe au user Hub | `POST /api/admin/tenants/link-app` |
| `hub mail-stats` | rate-limit mail 24h | `GET /api/admin/mail-rate-limit/stats` |
| `hub mcp-app` | registre des MCP d'apps de la porte MCP (list/add/remove) | `GET /api/admin/mcp-apps`<br>`POST /api/admin/mcp-apps`<br>`DELETE /api/admin/mcp-apps` |
| `hub membre` | ajouter ou retirer un membre d'une organisation ; un retrait coupe le Hub puis chaque app, relue (0/1/2) | `POST /api/admin/tenants/[id]/members`<br>`POST /api/admin/tenants/[id]/remove-member` |
| `hub notifuse:delete` | soft-delete le workspace Notifuse (30j) | `DELETE /api/admin/notifuse/delete` |
| `hub notifuse:plan` | pose le plan Notifuse d'un tenant | `POST /api/admin/notifuse/update-plan` |
| `hub notifuse:resume` | reprend le workspace Notifuse | `POST /api/admin/notifuse/resume` |
| `hub notifuse:status` | état du workspace Notifuse | `GET /api/admin/notifuse/status` |
| `hub notifuse:suspend` | suspend le workspace Notifuse | `POST /api/admin/notifuse/suspend` |
| `hub oauth-events` | événements de connexion OAuth | `GET /api/admin/oauth-events` |
| `hub oidc-client` | clients du fournisseur OIDC du Hub (list/add/rotate/disable/enable/remove) ; secret montré à add/rotate seulement | `GET /api/admin/oidc-clients`<br>`POST /api/admin/oidc-clients`<br>`DELETE /api/admin/oidc-clients`<br>`PATCH /api/admin/oidc-clients` |
| `hub open` | entrer chez un client : état des six apps et lien(s) | `POST /api/admin/impersonate` |
| `hub org` | organisation réglée une fois au Hub, reçue par les apps ; importer des membres depuis un CSV (0/1/2) | `GET /api/admin/organisations/[id]`<br>`PUT /api/admin/organisations/[id]`<br>`GET /api/admin/organisations/[id]/membres`<br>`POST /api/admin/organisations/[id]/membres`<br>`DELETE /api/admin/organisations/[id]/membres`<br>`GET /api/admin/organisations/[id]/idp`<br>`PUT /api/admin/organisations/[id]/idp`<br>`DELETE /api/admin/organisations/[id]/idp`<br>`GET /api/admin/organisations/[id]/liens`<br>`PUT /api/admin/organisations/[id]/liens`<br>`GET /api/admin/organisations/[id]/connexion`<br>`PUT /api/admin/organisations/[id]/connexion`<br>`POST /api/admin/organisations/[id]/connexion`<br>`DELETE /api/admin/organisations/[id]/connexion`<br>`PUT /api/admin/organisations/[id]/logo`<br>`DELETE /api/admin/organisations/[id]/logo` |
| `hub ouvrir` | ouvre une organisation dans ses apps et relit chacune (0 complet, 1 en partie, 2 refus) | `POST /api/admin/tenants/[id]/ouvrir` |
| `hub plan` | pose le plan d'une app pour un tenant (route moderne ; analytics, crm et builder : free/pro/business/enterprise ; academy : free/entreprise/internal/lifetime_partner/lifetime_site_vitrine) | `POST /api/admin/tenants/[id]/plan` |
| `hub programmes` | programmes de la porte MCP : en cours, perdus, terminés (lecture seule) | `GET /api/admin/programmes` |
| `hub raw` | tape n'importe quelle route admin | — |
| `hub reconcile` | trigger reconcile cross-app (dry-run) ; --ecarts : chaque écart, sa marche à suivre, et ce qui n'est pas câblé | `POST /api/admin/reconcile-trigger`<br>`GET /api/admin/appartenance` |
| `hub relier` | relie les espaces d'une app à leur tenant Hub (simulation sauf --appliquer) | `POST /api/admin/relier` |
| `hub sites-propres` | domaines propres d'une organisation (Analytics) : lire ; --definir remplace la liste (--confirm) | `GET /api/admin/tenants/[id]/sites-propres`<br>`POST /api/admin/tenants/[id]/sites-propres` |
| `hub suspension` | poser ou lever la suspension d'une organisation (0/1/2) | `POST /api/admin/tenants/[id]/suspension` |
| `hub tenant` | détail d'un user/tenant (lookup par email) | `POST /api/admin/users-lookup` |
| `hub tenants` | liste tous les tenants + état cross-app | `GET /api/admin/list-tenants` |
| `hub test-organisation` | marquer (24 h) ou démarquer une organisation de batterie (0/2) | `POST /api/admin/tenants/[id]/test` |
| `hub unlink` | délie une app d'un user Hub | `DELETE /api/admin/tenants/unlink-app` |
| `hub user` | fiche d'un compte par adresse (lecture seule) | `GET /api/admin/users/[email]` |
| `hub users:create` | crée un user Hub (idempotent sur email) ; --organisation : son organisation Hub aussi | `POST /api/admin/users/create` |
| `hub users:identity` | change le nom ou l'adresse d'un compte au Hub, poussé aux apps (--confirm) | `POST /api/admin/users/identity` |
| `hub users:orphans` | users sans tenant/session | `GET /api/admin/users/orphans` |

## Commandes `veridian`

| Commande | Ce qu'elle fait | Routes |
|---|---|---|
| `veridian <app> [<outil>]` | liste, décrit et exécute les outils d'une app par la porte MCP (rien de codé par app) | `POST /api/mcp` |
| `veridian chercher` | trouve un outil pour un besoin, toutes apps confondues | `POST /api/mcp` |
| `veridian docs` | référence des apps du compte, ou d'une app (outils, descriptions, paramètres), générée par la porte | `POST /api/mcp` |
| `veridian hub adresses_lister` | mes adresses de connexion : principale, prouvée, secondaires (lecture) | `GET /api/account/adresses` |
| `veridian hub coffre_journal` | le journal du coffre de mon organisation, sans valeur (propriétaire ou admin) | `GET /api/coffre/audit` |
| `veridian hub coffre_lister` | les secrets du coffre de mon organisation, sans valeur (lecture) | `GET /api/coffre` |
| `veridian hub coffre_retirer` | retirer un secret du coffre par son identifiant (propriétaire ou admin) | `DELETE /api/coffre/[id]` |
| `veridian hub executer_programme` | traitement en masse par un petit programme, quand Mon IA l'a ouvert | outil `hub.executer_programme` de la porte |
| `veridian hub federation_lister` | le fournisseur de connexion de mon organisation relié à mon compte (lecture) | `GET /api/account/federation` |
| `veridian hub gmail_essai` | envoyer un mail d'essai par mon Gmail, à mon adresse | `POST /api/gmail/test-send` |
| `veridian hub ia_branchements` | les IA branchées à mon compte, sans clé (lecture) | `GET /api/ia/branchement` |
| `veridian hub integrations_lister` | liaisons entre les apps de mon organisation, comme /dashboard/liaisons | outil `hub.integrations_lister` de la porte |
| `veridian hub integrations_regler` | allumer ou éteindre une liaison, même geste que le formulaire de /dashboard/liaisons | `POST /api/integrations/regler` |
| `veridian hub invitation_revoquer` | révoquer une invitation que j'ai envoyée à une autre app | `POST /api/invitations/revoke/[id]` |
| `veridian hub methodes_connexion` | mes méthodes de connexion reliées, sans jeton (lecture) | `GET /api/account/connected-providers` |
| `veridian hub mon_compte` | mon compte : adresse, espaces, plans, essai, apps ouvertes | outil `hub.mon_compte` de la porte |
| `veridian hub nom_modifier` | changer le nom affiché de mon compte ; l'adresse se change à l'écran | outil `hub.nom_modifier` de la porte |
| `veridian hub organisation_compte_service_revoquer` | révoquer un compte de service de mon organisation (propriétaire ou admin) | `DELETE /api/organisations/comptes-service/[id]` |
| `veridian hub organisation_comptes_service` | comptes de service de mon organisation, sans secret (propriétaire ou admin) | `GET /api/organisations/comptes-service` |
| `veridian hub organisation_regler` | régler mon organisation (type, nom affiché, couleurs), comme /dashboard/organisation sans le logo | `POST /api/organisations/regler` |
| `veridian jeton` | JWT d'app (RFC 8693) pour un script, `--org` pour une de ses organisations | `POST /api/oauth/token` |
| `veridian kit` | installe ou met à jour les skills et branche les harnais d'IA détectés | `POST /api/mcp` |
| `veridian login` | connexion (device flow : un code à saisir dans le navigateur) | `POST /api/oauth/device_authorization`<br>`POST /api/oauth/token` |
| `veridian logout` | révoque la connexion au Hub, puis efface le cache | `POST /api/oauth/revoke` |
| `veridian maj` | se remplace par la version servie par son Hub (/cli/veridian.mjs) | — |
| `veridian whoami` | la personne connectée | `GET /api/oauth/userinfo` |

## Routes HTTP

| Méthode | Route | Fichier | Couverte par |
|---|---|---|---|
| GET | `/.well-known/jwks.json` | `app/.well-known/jwks.json/route.ts` | machine : clés publiques des JWT, lues par les apps qui vérifient les jetons |
| GET | `/.well-known/oauth-authorization-server` | `app/.well-known/oauth-authorization-server/route.ts` | machine : découverte OAuth (RFC 8414), lue par les clients MCP et veridian |
| GET | `/.well-known/oauth-protected-resource` | `app/.well-known/oauth-protected-resource/route.ts` | machine : découverte de la ressource protégée (RFC 9728), lue par les clients MCP |
| GET | `/.well-known/oauth-protected-resource/api/mcp` | `app/.well-known/oauth-protected-resource/api/mcp/route.ts` | machine : découverte de la ressource protégée de la porte MCP, lue par les clients MCP |
| GET | `/api/account/adresses` | `app/api/account/adresses/route.ts` | `veridian hub adresses_lister` |
| POST | `/api/account/adresses` | `app/api/account/adresses/route.ts` | écran : changer d'adresse : preuve récente (24 h) exigée à l'écran, preuve envoyée à la nouvelle ; la porte n'a aucune preuve récente de connexion. Pas d'équivalent CLI |
| POST | `/api/account/adresses/annuler` | `app/api/account/adresses/annuler/route.ts` | écran : lien d'annulation reçu par l'ANCIENNE adresse (72 h) : un clic de la personne, jamais un script |
| GET | `/api/account/connected-providers` | `app/api/account/connected-providers/route.ts` | `veridian hub methodes_connexion` |
| DELETE | `/api/account/connected-providers/[provider]` | `app/api/account/connected-providers/[provider]/route.ts` | écran : retirer une méthode de connexion : preuve récente dans le navigateur (sécurité du compte) |
| GET | `/api/account/federation` | `app/api/account/federation/route.ts` | `veridian hub federation_lister` |
| POST | `/api/account/federation` | `app/api/account/federation/route.ts` | écran : relier ou délier son compte au fournisseur de son organisation : aller-retour chez le fournisseur |
| POST | `/api/account/password` | `app/api/account/password/route.ts` | écran : mot de passe : saisi par la personne, jamais passé à un CLI ni à une IA |
| PATCH | `/api/account/profile` | `app/api/account/profile/route.ts` | écran : nom : outil hub.nom_modifier (veridian hub nom_modifier) ; adresse : écran, preuve récente (24 h) exigée, que la porte n'a pas |
| GET | `/api/account/recent-subscription` | `app/api/account/recent-subscription/route.ts` | écran : retour de paiement Stripe affiché après le Checkout |
| POST | `/api/account/sessions/revoke-all` | `app/api/account/sessions/revoke-all/route.ts` | écran : se déconnecter partout : geste à l'écran ; coupe aussi la session de l'appelant, sans preuve récente côté porte |
| POST | `/api/account/supprimer` | `app/api/account/supprimer/route.ts` | écran : supprimer son compte : geste irréversible de la personne, adresse retapée et preuve récente, jamais par un CLI ni une IA |
| POST | `/api/admin/alerte-test` | `app/api/admin/alerte-test/route.ts` | `hub alerte-test` |
| GET | `/api/admin/appartenance` | `app/api/admin/appartenance/route.ts` | `hub reconcile` |
| GET | `/api/admin/audit-log` | `app/api/admin/audit-log/route.ts` | `hub audit` |
| GET | `/api/admin/comptes-provisionnes` | `app/api/admin/comptes-provisionnes/route.ts` | `hub comptes` |
| POST | `/api/admin/comptes-provisionnes` | `app/api/admin/comptes-provisionnes/route.ts` | `hub comptes` |
| GET | `/api/admin/comptes-sans-preuve` | `app/api/admin/comptes-sans-preuve/route.ts` | `hub comptes` |
| GET | `/api/admin/comptes-service` | `app/api/admin/comptes-service/route.ts` | `hub compte-service` |
| POST | `/api/admin/comptes-service` | `app/api/admin/comptes-service/route.ts` | `hub compte-service` |
| DELETE | `/api/admin/comptes-service/[id]` | `app/api/admin/comptes-service/[id]/route.ts` | `hub compte-service` |
| DELETE | `/api/admin/connecteurs` | `app/api/admin/connecteurs/route.ts` | `hub connecteur` |
| GET | `/api/admin/connecteurs` | `app/api/admin/connecteurs/route.ts` | `hub connecteur` |
| POST | `/api/admin/connecteurs` | `app/api/admin/connecteurs/route.ts` | `hub connecteur` |
| GET | `/api/admin/crm-retraits` | `app/api/admin/crm-retraits/route.ts` | `hub crm-retraits` |
| POST | `/api/admin/crm-retraits` | `app/api/admin/crm-retraits/route.ts` | `hub crm-retraits` |
| POST | `/api/admin/delegation/poignee` | `app/api/admin/delegation/poignee/route.ts` | machine : épreuve de batterie (comptes de test marqués seulement), appelée par e2e/systeme-sso |
| DELETE | `/api/admin/delete-tenant` | `app/api/admin/delete-tenant/route.ts` | `hub delete-tenant` |
| POST | `/api/admin/emprunt` | `app/api/admin/emprunt/route.ts` | écran : entrer chez un client depuis l'écran d'administration (session d'admin, jamais la clé) ; équivalent CLI : hub open |
| POST | `/api/admin/grant-plan` | `app/api/admin/grant-plan/route.ts` | `hub grant-plan` |
| GET | `/api/admin/ia/atelier` | `app/api/admin/ia/atelier/route.ts` | `hub ia` |
| POST | `/api/admin/ia/atelier` | `app/api/admin/ia/atelier/route.ts` | `hub ia` |
| DELETE | `/api/admin/ia/branchement` | `app/api/admin/ia/branchement/route.ts` | `hub ia` |
| GET | `/api/admin/ia/branchement` | `app/api/admin/ia/branchement/route.ts` | `hub ia` |
| POST | `/api/admin/ia/branchement` | `app/api/admin/ia/branchement/route.ts` | `hub ia` |
| POST | `/api/admin/impersonate` | `app/api/admin/impersonate/route.ts` | `hub impersonate`, `hub open` |
| POST | `/api/admin/integrations` | `app/api/admin/integrations/route.ts` | écran : banc d'essai provisoire de la page Intégrations (session d'admin, même origine, ses propres comptes) |
| GET | `/api/admin/ip-vue` | `app/api/admin/ip-vue/route.ts` | `hub ip-vue` |
| GET | `/api/admin/jetons` | `app/api/admin/jetons/route.ts` | `hub jetons` |
| POST | `/api/admin/jetons` | `app/api/admin/jetons/route.ts` | `hub jetons` |
| GET | `/api/admin/list-tenants` | `app/api/admin/list-tenants/route.ts` | `hub admin-partout`, `hub doctor`, `hub tenants` |
| GET | `/api/admin/mail-rate-limit/stats` | `app/api/admin/mail-rate-limit/stats/route.ts` | `hub mail-stats` |
| DELETE | `/api/admin/mcp-apps` | `app/api/admin/mcp-apps/route.ts` | `hub mcp-app` |
| GET | `/api/admin/mcp-apps` | `app/api/admin/mcp-apps/route.ts` | `hub mcp-app` |
| POST | `/api/admin/mcp-apps` | `app/api/admin/mcp-apps/route.ts` | `hub mcp-app` |
| DELETE | `/api/admin/notifuse/delete` | `app/api/admin/notifuse/delete/route.ts` | `hub notifuse:delete` |
| POST | `/api/admin/notifuse/magic-link` | `app/api/admin/notifuse/magic-link/route.ts` | écran : exige une session d'admin du navigateur ; équivalent CLI : hub impersonate |
| POST | `/api/admin/notifuse/resume` | `app/api/admin/notifuse/resume/route.ts` | `hub notifuse:resume` |
| GET | `/api/admin/notifuse/status` | `app/api/admin/notifuse/status/route.ts` | `hub notifuse:status` |
| POST | `/api/admin/notifuse/suspend` | `app/api/admin/notifuse/suspend/route.ts` | `hub notifuse:suspend` |
| POST | `/api/admin/notifuse/update-plan` | `app/api/admin/notifuse/update-plan/route.ts` | `hub notifuse:plan` |
| GET | `/api/admin/oauth-events` | `app/api/admin/oauth-events/route.ts` | `hub oauth-events` |
| DELETE | `/api/admin/oidc-clients` | `app/api/admin/oidc-clients/route.ts` | `hub oidc-client` |
| GET | `/api/admin/oidc-clients` | `app/api/admin/oidc-clients/route.ts` | `hub oidc-client` |
| PATCH | `/api/admin/oidc-clients` | `app/api/admin/oidc-clients/route.ts` | `hub oidc-client` |
| POST | `/api/admin/oidc-clients` | `app/api/admin/oidc-clients/route.ts` | `hub oidc-client` |
| POST | `/api/admin/onboarding/invite` | `app/api/admin/onboarding/invite/route.ts` | `hub invite` |
| GET | `/api/admin/organisations/[id]` | `app/api/admin/organisations/[id]/route.ts` | `hub appliquer`, `hub org` |
| PUT | `/api/admin/organisations/[id]` | `app/api/admin/organisations/[id]/route.ts` | `hub appliquer`, `hub org` |
| DELETE | `/api/admin/organisations/[id]/connexion` | `app/api/admin/organisations/[id]/connexion/route.ts` | `hub org` |
| GET | `/api/admin/organisations/[id]/connexion` | `app/api/admin/organisations/[id]/connexion/route.ts` | `hub org` |
| POST | `/api/admin/organisations/[id]/connexion` | `app/api/admin/organisations/[id]/connexion/route.ts` | `hub org` |
| PUT | `/api/admin/organisations/[id]/connexion` | `app/api/admin/organisations/[id]/connexion/route.ts` | `hub org` |
| DELETE | `/api/admin/organisations/[id]/idp` | `app/api/admin/organisations/[id]/idp/route.ts` | `hub org` |
| GET | `/api/admin/organisations/[id]/idp` | `app/api/admin/organisations/[id]/idp/route.ts` | `hub org` |
| PUT | `/api/admin/organisations/[id]/idp` | `app/api/admin/organisations/[id]/idp/route.ts` | `hub org` |
| GET | `/api/admin/organisations/[id]/liens` | `app/api/admin/organisations/[id]/liens/route.ts` | `hub org` |
| PUT | `/api/admin/organisations/[id]/liens` | `app/api/admin/organisations/[id]/liens/route.ts` | `hub org` |
| DELETE | `/api/admin/organisations/[id]/logo` | `app/api/admin/organisations/[id]/logo/route.ts` | `hub org` |
| PUT | `/api/admin/organisations/[id]/logo` | `app/api/admin/organisations/[id]/logo/route.ts` | `hub org` |
| DELETE | `/api/admin/organisations/[id]/membres` | `app/api/admin/organisations/[id]/membres/route.ts` | `hub org` |
| GET | `/api/admin/organisations/[id]/membres` | `app/api/admin/organisations/[id]/membres/route.ts` | `hub org` |
| POST | `/api/admin/organisations/[id]/membres` | `app/api/admin/organisations/[id]/membres/route.ts` | `hub appliquer`, `hub org` |
| GET | `/api/admin/programmes` | `app/api/admin/programmes/route.ts` | `hub programmes` |
| POST | `/api/admin/reconcile-trigger` | `app/api/admin/reconcile-trigger/route.ts` | `hub reconcile` |
| POST | `/api/admin/relier` | `app/api/admin/relier/route.ts` | `hub relier` |
| POST | `/api/admin/tenant-billing-state` | `app/api/admin/tenant-billing-state/route.ts` | `hub billing-state` |
| DELETE | `/api/admin/tenants/[id]` | `app/api/admin/tenants/[id]/route.ts` | `hub espace-vide` |
| POST | `/api/admin/tenants/[id]/admins-plateforme` | `app/api/admin/tenants/[id]/admins-plateforme/route.ts` | `hub admin-partout` |
| GET | `/api/admin/tenants/[id]/liaisons` | `app/api/admin/tenants/[id]/liaisons/route.ts` | `hub liaisons` |
| POST | `/api/admin/tenants/[id]/members` | `app/api/admin/tenants/[id]/members/route.ts` | `hub membre` |
| POST | `/api/admin/tenants/[id]/ouvrir` | `app/api/admin/tenants/[id]/ouvrir/route.ts` | `hub ouvrir` |
| POST | `/api/admin/tenants/[id]/plan` | `app/api/admin/tenants/[id]/plan/route.ts` | `hub plan` |
| POST | `/api/admin/tenants/[id]/remove-member` | `app/api/admin/tenants/[id]/remove-member/route.ts` | `hub membre` |
| GET | `/api/admin/tenants/[id]/sites-propres` | `app/api/admin/tenants/[id]/sites-propres/route.ts` | `hub sites-propres` |
| POST | `/api/admin/tenants/[id]/sites-propres` | `app/api/admin/tenants/[id]/sites-propres/route.ts` | `hub sites-propres` |
| POST | `/api/admin/tenants/[id]/suspension` | `app/api/admin/tenants/[id]/suspension/route.ts` | `hub suspension` |
| POST | `/api/admin/tenants/[id]/test` | `app/api/admin/tenants/[id]/test/route.ts` | `hub test-organisation` |
| POST | `/api/admin/tenants/app-access` | `app/api/admin/tenants/app-access/route.ts` | `hub app-access` |
| POST | `/api/admin/tenants/link-app` | `app/api/admin/tenants/link-app/route.ts` | `hub link` |
| DELETE | `/api/admin/tenants/unlink-app` | `app/api/admin/tenants/unlink-app/route.ts` | `hub unlink` |
| POST | `/api/admin/users-lookup` | `app/api/admin/users-lookup/route.ts` | `hub admin-partout`, `hub appliquer`, `hub espace-vide`, `hub tenant` |
| GET | `/api/admin/users/[email]` | `app/api/admin/users/[email]/route.ts` | `hub user` |
| POST | `/api/admin/users/create` | `app/api/admin/users/create/route.ts` | `hub appliquer`, `hub users:create` |
| POST | `/api/admin/users/identity` | `app/api/admin/users/identity/route.ts` | `hub users:identity` |
| GET | `/api/admin/users/orphans` | `app/api/admin/users/orphans/route.ts` | `hub users:orphans` |
| POST | `/api/apps/porte-locale` | `app/api/apps/porte-locale/route.ts` | machine : appelée par les apps signées (porte locale, CONTRAT-HUB §6bis.8.0.1) |
| GET | `/api/auth/[...nextauth]` | `app/api/auth/[...nextauth]/route.ts` | écran : moteur Auth.js du navigateur ; équivalent CLI : veridian login |
| POST | `/api/auth/[...nextauth]` | `app/api/auth/[...nextauth]/route.ts` | écran : moteur Auth.js du navigateur ; équivalent CLI : veridian login |
| GET | `/api/auth/bounce/complete` | `app/api/auth/bounce/complete/route.ts` | écran : rebond du navigateur vers une app (session Hub ouverte) |
| GET | `/api/auth/bounce/prepare` | `app/api/auth/bounce/prepare/route.ts` | écran : rebond du navigateur vers une app |
| POST | `/api/auth/callback/google-one-tap` | `app/api/auth/callback/google-one-tap/route.ts` | écran : connexion Google One Tap dans la page |
| POST | `/api/auth/code/demander` | `app/api/auth/code/demander/route.ts` | écran : connexion par code reçu par mail, demandée par la personne sur la page de connexion ; équivalent CLI : veridian login |
| POST | `/api/auth/email-proof/confirm` | `app/api/auth/email-proof/confirm/route.ts` | écran : preuve d'adresse par le lien reçu |
| POST | `/api/auth/email-proof/send` | `app/api/auth/email-proof/send/route.ts` | écran : envoi du lien de preuve d'adresse, depuis la page de la personne |
| POST | `/api/auth/emprunt/sortir` | `app/api/auth/emprunt/sortir/route.ts` | écran : l'administrateur quitte un emprunt et retrouve sa session |
| GET | `/api/auth/federation/callback` | `app/api/auth/federation/callback/route.ts` | écran : retour du fournisseur OIDC d'une organisation |
| POST | `/api/auth/federation/premiere` | `app/api/auth/federation/premiere/route.ts` | écran : première entrée par le fournisseur d'une organisation |
| GET | `/api/auth/federation/prouver` | `app/api/auth/federation/prouver/route.ts` | écran : preuve d'adresse par le fournisseur d'une organisation |
| POST | `/api/auth/federation/prouver` | `app/api/auth/federation/prouver/route.ts` | écran : preuve d'adresse par le fournisseur d'une organisation |
| POST | `/api/auth/federation/saml` | `app/api/auth/federation/saml/route.ts` | écran : retour SAML (POST du fournisseur via le navigateur) |
| GET | `/api/auth/federation/saml/suite` | `app/api/auth/federation/saml/suite/route.ts` | écran : suite du retour SAML dans le navigateur |
| GET | `/api/auth/impersonate-callback` | `app/api/auth/impersonate-callback/route.ts` | écran : arrivée d'un emprunt dans le navigateur ; équivalent CLI : hub open |
| POST | `/api/auth/impersonate-set` | `app/api/auth/impersonate-set/route.ts` | écran : pose du cookie d'emprunt ; équivalent CLI : hub open |
| POST | `/api/auth/methode` | `app/api/auth/methode/route.ts` | écran : aiguillage de la page de connexion selon le domaine de l'adresse |
| POST | `/api/auth/mfa/prouver/envoyer` | `app/api/auth/mfa/prouver/envoyer/route.ts` | écran : preuve MFA d'une session admin ouverte par Google ou par l'organisation : code envoyé à la personne, saisi à l'écran (CASA 3.3.1) |
| POST | `/api/auth/mfa/prouver/valider` | `app/api/auth/mfa/prouver/valider/route.ts` | écran : preuve MFA d'une session admin : code saisi par la personne (CASA 3.3.1) |
| POST | `/api/auth/mfa/resend` | `app/api/auth/mfa/resend/route.ts` | écran : code de double authentification, saisi par la personne |
| POST | `/api/auth/mfa/start` | `app/api/auth/mfa/start/route.ts` | écran : code de double authentification, saisi par la personne |
| POST | `/api/auth/mfa/toggle` | `app/api/auth/mfa/toggle/route.ts` | écran : activer ou couper la double authentification : preuve récente, sécurité du compte |
| POST | `/api/auth/mfa/verify` | `app/api/auth/mfa/verify/route.ts` | écran : code de double authentification, saisi par la personne |
| POST | `/api/auth/session-hint/clear` | `app/api/auth/session-hint/clear/route.ts` | écran : indice de session du navigateur (connexion silencieuse des apps) |
| POST | `/api/auth/session-hint/refresh` | `app/api/auth/session-hint/refresh/route.ts` | écran : indice de session du navigateur (connexion silencieuse des apps) |
| POST | `/api/auth/signup` | `app/api/auth/signup/route.ts` | écran : inscription par la page ; équivalent admin : hub users:create |
| POST | `/api/billing/checkout` | `app/api/billing/checkout/route.ts` | écran : paiement Stripe Checkout : la carte se saisit chez Stripe, par la personne |
| GET | `/api/coffre` | `app/api/coffre/route.ts` | `veridian hub coffre_lister` |
| POST | `/api/coffre` | `app/api/coffre/route.ts` | écran : poser un secret : la valeur se saisit à l'écran, jamais en argument d'outil (docs/COFFRE.md, docs/MON-IA.md) |
| DELETE | `/api/coffre/[id]` | `app/api/coffre/[id]/route.ts` | `veridian hub coffre_retirer` |
| PUT | `/api/coffre/[id]` | `app/api/coffre/[id]/route.ts` | écran : faire tourner un secret : la nouvelle valeur se saisit à l'écran, jamais en argument d'outil (docs/COFFRE.md) |
| POST | `/api/coffre/alerte` | `app/api/coffre/alerte/route.ts` | machine : alerte de volume du Worker coffre-clients, signée |
| POST | `/api/coffre/app` | `app/api/coffre/app/route.ts` | machine : jeton de lecture du coffre pour une app signée |
| GET | `/api/coffre/audit` | `app/api/coffre/audit/route.ts` | `veridian hub coffre_journal` |
| GET | `/api/config` | `app/api/config/route.ts` | machine : configuration publique lue par les pages |
| POST | `/api/connecteurs` | `app/api/connecteurs/route.ts` | écran : brancher un connecteur : preuve récente et consentement chez le fournisseur dans le navigateur (retour /api/connecteurs/retour) |
| GET | `/api/connecteurs/retour` | `app/api/connecteurs/retour/route.ts` | écran : retour du fournisseur après consentement (navigateur) |
| POST | `/api/cron/alerte` | `app/api/cron/alerte/route.ts` | machine : tâche planifiée (CRON_SECRET), jouée par all-cron |
| POST | `/api/cron/cleanup-orphan-users` | `app/api/cron/cleanup-orphan-users/route.ts` | machine : tâche planifiée (CRON_SECRET), jouée par all-cron |
| GET | `/api/cron/cleanup-trials` | `app/api/cron/cleanup-trials/route.ts` | machine : tâche planifiée (CRON_SECRET), jouée par all-cron |
| POST | `/api/cron/cleanup-trials` | `app/api/cron/cleanup-trials/route.ts` | machine : tâche planifiée (CRON_SECRET), jouée par all-cron |
| GET | `/api/cron/reconcile-tenants` | `app/api/cron/reconcile-tenants/route.ts` | machine : tâche planifiée (CRON_SECRET) ; équivalent admin : hub reconcile |
| POST | `/api/cron/reconcile-tenants` | `app/api/cron/reconcile-tenants/route.ts` | machine : tâche planifiée (CRON_SECRET) ; équivalent admin : hub reconcile |
| GET | `/api/cron/trial-drift-detection` | `app/api/cron/trial-drift-detection/route.ts` | machine : tâche planifiée (CRON_SECRET), jouée par all-cron |
| POST | `/api/cron/trial-drift-detection` | `app/api/cron/trial-drift-detection/route.ts` | machine : tâche planifiée (CRON_SECRET), jouée par all-cron |
| GET | `/api/cron/trial-tick` | `app/api/cron/trial-tick/route.ts` | machine : tâche planifiée (CRON_SECRET), toutes les 30 min |
| POST | `/api/cron/trial-tick` | `app/api/cron/trial-tick/route.ts` | machine : tâche planifiée (CRON_SECRET), toutes les 30 min |
| POST | `/api/csp` | `app/api/csp/route.ts` | machine : rapports de violation CSP envoyés par le navigateur |
| POST | `/api/delegation/jeton` | `app/api/delegation/jeton/route.ts` | machine : jeton de délégation demandé par une app signée |
| POST | `/api/delegation/paires` | `app/api/delegation/paires/route.ts` | machine : appelée par une app signée (jeton de délégation), jamais par une personne ; les liaisons se lisent par hub.integrations_lister |
| POST | `/api/delegation/poignees` | `app/api/delegation/poignees/route.ts` | machine : poignées de délégation demandées par une app après l'OIDC (id_token) |
| POST | `/api/evenements/analytics/lot` | `app/api/evenements/analytics/lot/route.ts` | machine : événements poussés par Analytics, signés |
| POST | `/api/evenements/notifuse` | `app/api/evenements/notifuse/route.ts` | machine : événements poussés par Mail, signés |
| POST | `/api/evenements/notifuse/lot` | `app/api/evenements/notifuse/lot/route.ts` | machine : événements poussés par Mail, signés |
| POST | `/api/fournisseurs/[fournisseur]/consentement` | `app/api/fournisseurs/[fournisseur]/consentement/route.ts` | écran : consentement chez Microsoft, Google ou Infomaniak (navigateur) |
| POST | `/api/fournisseurs/[fournisseur]/jeton` | `app/api/fournisseurs/[fournisseur]/jeton/route.ts` | machine : jeton d'un fournisseur rendu à une app signée |
| GET | `/api/fournisseurs/[fournisseur]/retour` | `app/api/fournisseurs/[fournisseur]/retour/route.ts` | écran : retour du fournisseur après consentement (navigateur) |
| GET | `/api/gmail/connect` | `app/api/gmail/connect/route.ts` | écran : consentement Google pour l'envoi Gmail (navigateur) |
| GET | `/api/gmail/connect/callback` | `app/api/gmail/connect/callback/route.ts` | écran : retour Google après consentement (navigateur) |
| POST | `/api/gmail/disconnect` | `app/api/gmail/disconnect/route.ts` | écran : débrancher Gmail : geste à l'écran ; reconnecter exige un consentement Google dans le navigateur |
| POST | `/api/gmail/test-send` | `app/api/gmail/test-send/route.ts` | `veridian hub gmail_essai` |
| GET | `/api/health` | `app/api/health/route.ts` | `hub doctor` |
| GET | `/api/hub/connexions-ia` | `app/api/hub/connexions-ia/route.ts` | machine : assistants IA reliés à un compte, lus par les apps signées |
| POST | `/api/ia/abonnement` | `app/api/ia/abonnement/route.ts` | écran : abonnement Claude de Mon IA : connexion chez Anthropic dans le navigateur, engagement de dépense (loi 1) |
| POST | `/api/ia/activation` | `app/api/ia/activation/route.ts` | écran : interrupteur de Mon IA par app : une IA ne s'ouvre pas elle-même l'accès aux apps, allumé à la main (docs/MON-IA.md) |
| GET | `/api/ia/atelier/connecter` | `app/api/ia/atelier/connecter/route.ts` | écran : connexion de l'atelier IA depuis la page Mon IA |
| POST | `/api/ia/atelier/connecter` | `app/api/ia/atelier/connecter/route.ts` | écran : connexion de l'atelier IA depuis la page Mon IA |
| POST | `/api/ia/atelier/fermer` | `app/api/ia/atelier/fermer/route.ts` | écran : fermer l'atelier : débranche l'abonnement Claude et coupe le volume, sans preuve récente côté porte |
| POST | `/api/ia/atelier/lecture-seule` | `app/api/ia/atelier/lecture-seule/route.ts` | machine : appelée par l'atelier IA, signée par lui ; jamais par une personne |
| POST | `/api/ia/atelier/outil` | `app/api/ia/atelier/outil/route.ts` | machine : appelée par l'atelier IA pour un tour de conversation, signée par lui ; les outils sont ceux de la porte |
| DELETE | `/api/ia/branchement` | `app/api/ia/branchement/route.ts` | écran : débrancher une IA : geste à l'écran ; la porte n'a aucune preuve récente, un jeton volé couperait l'IA sans trace (docs/MON-IA.md) |
| GET | `/api/ia/branchement` | `app/api/ia/branchement/route.ts` | `veridian hub ia_branchements` |
| POST | `/api/ia/branchement` | `app/api/ia/branchement/route.ts` | écran : brancher une IA avec sa clé : saisie par la personne, jamais en argument (docs/MON-IA.md) |
| POST | `/api/ia/chat` | `app/api/ia/chat/route.ts` | écran : fenêtre de discussion du tableau de bord |
| POST | `/api/ia/etat` | `app/api/ia/etat/route.ts` | écran : état de la fenêtre de discussion (affichée seulement si elle répond) |
| GET | `/api/ia/fil` | `app/api/ia/fil/route.ts` | écran : fil de la fenêtre de discussion du tableau de bord |
| POST | `/api/ia/v1/chat/completions` | `app/api/ia/v1/chat/completions/route.ts` | machine : API compatible OpenAI, appelée par le chat natif du CRM avec sa clé |
| GET | `/api/ia/v1/models` | `app/api/ia/v1/models/route.ts` | machine : API compatible OpenAI, appelée par le chat natif du CRM avec sa clé |
| POST | `/api/integrations/confirmer` | `app/api/integrations/confirmer/route.ts` | écran : le clic du propriétaire qui confirme une liaison : preuve récente, jamais un emprunt |
| POST | `/api/integrations/regler` | `app/api/integrations/regler/route.ts` | `veridian hub integrations_regler` |
| POST | `/api/invitations/[token]/accept` | `app/api/invitations/[token]/accept/route.ts` | écran : la personne invitée accepte, avec sa session |
| GET | `/api/invitations/[token]/verify` | `app/api/invitations/[token]/verify/route.ts` | écran : page d'invitation ouverte par la personne invitée |
| POST | `/api/invitations/create` | `app/api/invitations/create/route.ts` | machine : invitation demandée par une app signée |
| POST | `/api/invitations/revoke/[id]` | `app/api/invitations/revoke/[id]/route.ts` | `veridian hub invitation_revoquer` |
| GET | `/api/mail/gmail/compte` | `app/api/mail/gmail/compte/route.ts` | machine : compte Gmail relié, lu par Notifuse (compte de service plateforme mail:envoi) au retour du consentement |
| GET | `/api/mail/gmail/comptes` | `app/api/mail/gmail/comptes/route.ts` | machine : boîtes Gmail reliées et limite du plan, lues par Notifuse (compte de service plateforme mail:envoi) |
| POST | `/api/mail/gmail/deconnecter` | `app/api/mail/gmail/deconnecter/route.ts` | machine : déconnexion d une boîte Gmail demandée par Notifuse (compte de service plateforme mail:envoi), révoquée chez Google |
| POST | `/api/mail/gmail/envoyer` | `app/api/mail/gmail/envoyer/route.ts` | machine : envoi du MIME de Notifuse par le Gmail relié (compte de service plateforme mail:envoi), jamais un geste humain |
| POST | `/api/mail/send-as-user` | `app/api/mail/send-as-user/route.ts` | machine : envoi au nom d'une personne, par une app signée |
| DELETE | `/api/mcp` | `app/api/mcp/route.ts` | machine : protocole MCP (fin de session) des harnais d'IA ; veridian passe par POST /api/mcp |
| GET | `/api/mcp` | `app/api/mcp/route.ts` | machine : protocole MCP (flux) des harnais d'IA ; veridian passe par POST /api/mcp |
| POST | `/api/mcp` | `app/api/mcp/route.ts` | `veridian <app> [<outil>]`, `veridian chercher`, `veridian docs`, `veridian kit` |
| GET | `/api/mcp/liens-installation` | `app/api/mcp/liens-installation/route.ts` | écran : liens d'installation affichés sur la page Mon IA ; équivalent CLI : veridian kit install |
| GET | `/api/me/lite` | `app/api/me/lite/route.ts` | machine : en-tête de compte lu par le front des apps (CORS) |
| POST | `/api/oauth/authorize` | `app/api/oauth/authorize/route.ts` | écran : consentement OAuth d'un client MCP, par la personne |
| POST | `/api/oauth/device/decision` | `app/api/oauth/device/decision/route.ts` | écran : la personne valide le code affiché par veridian login |
| POST | `/api/oauth/device_authorization` | `app/api/oauth/device_authorization/route.ts` | `veridian login` |
| POST | `/api/oauth/register` | `app/api/oauth/register/route.ts` | machine : enregistrement dynamique d'un client MCP (RFC 7591) |
| POST | `/api/oauth/revoke` | `app/api/oauth/revoke/route.ts` | `veridian logout` |
| POST | `/api/oauth/token` | `app/api/oauth/token/route.ts` | `hub compte-service`, `veridian jeton`, `veridian login` |
| GET | `/api/oauth/userinfo` | `app/api/oauth/userinfo/route.ts` | `veridian whoami` |
| POST | `/api/oidc/interne/compte` | `app/api/oidc/interne/compte/route.ts` | machine : service hub-oidc (fournisseur OIDC) vers le Hub |
| POST | `/api/oidc/interne/fin-session` | `app/api/oidc/interne/fin-session/route.ts` | machine : service hub-oidc (fournisseur OIDC) vers le Hub |
| POST | `/api/oidc/interne/session` | `app/api/oidc/interne/session/route.ts` | machine : service hub-oidc (fournisseur OIDC) vers le Hub |
| GET | `/api/onboarding/[token]` | `app/api/onboarding/[token]/route.ts` | écran : lien de première connexion ouvert par la personne invitée ; équivalent admin : hub invite |
| POST | `/api/onboarding/[token]/activate` | `app/api/onboarding/[token]/activate/route.ts` | écran : activation par la personne invitée (elle choisit sa connexion) |
| POST | `/api/onboarding/[token]/renouveler` | `app/api/onboarding/[token]/renouveler/route.ts` | écran : renouvellement d'un lien expiré par la personne ; équivalent admin : hub invite |
| GET | `/api/onboarding/qualification` | `app/api/onboarding/qualification/route.ts` | écran : questionnaire d'arrivée |
| POST | `/api/onboarding/qualification` | `app/api/onboarding/qualification/route.ts` | écran : questionnaire d'arrivée |
| POST | `/api/organisations/active` | `app/api/organisations/active/route.ts` | écran : choisir l'organisation active : cookie de navigateur (veridian_org) ; le CLI vise son organisation à chaque appel (espace=<slug>, veridian --org, docs/CONTRAT-CLI.md §7.3) |
| POST | `/api/organisations/activite` | `app/api/organisations/activite/route.ts` | machine : appelée par Academy avec une signature à nonce : l'activité d'un membre, jamais une personne |
| GET | `/api/organisations/comptes-service` | `app/api/organisations/comptes-service/route.ts` | `veridian hub organisation_comptes_service` |
| POST | `/api/organisations/comptes-service` | `app/api/organisations/comptes-service/route.ts` | écran : créer un compte de service : le secret n'est rendu qu'une fois et ne doit pas entrer dans la conversation d'une IA (docs/CONTRAT-CLI.md §6.1) ; écran /dashboard/organisation |
| DELETE | `/api/organisations/comptes-service/[id]` | `app/api/organisations/comptes-service/[id]/route.ts` | `veridian hub organisation_compte_service_revoquer` |
| POST | `/api/organisations/connexion` | `app/api/organisations/connexion/route.ts` | écran : connexion obligatoire de mon organisation : preuve récente de 24 h de la session web (lib/auth/recent-auth.ts), qu'un jeton CLI ne porte pas ; propriétaire seul (écran /dashboard/organisation) |
| POST | `/api/organisations/fournisseur` | `app/api/organisations/fournisseur/route.ts` | écran : fournisseur d'identité de mon organisation : essai de connexion par la personne avant l'enregistrement (admin : hub org idp) |
| POST | `/api/organisations/lire` | `app/api/organisations/lire/route.ts` | machine : document d'organisation relu par une app signée (rattrapage) |
| POST | `/api/organisations/membres` | `app/api/organisations/membres/route.ts` | écran : invitation depuis l'écran Membres (propriétaire ou admin) ; même passage que `hub org importer` |
| PATCH | `/api/organisations/nom` | `app/api/organisations/nom/route.ts` | écran : renommage de l'espace depuis Paramètres (propriétaire) ; pas de commande CLI pour le nom d'espace |
| POST | `/api/organisations/regler` | `app/api/organisations/regler/route.ts` | `veridian hub organisation_regler` |
| GET | `/api/pricing/plans` | `app/api/pricing/plans/route.ts` | machine : grille publique lue par les pages de prix |
| GET | `/api/public/org/[id]/logo` | `app/api/public/org/[id]/logo/route.ts` | machine : logo public d'une organisation, lu par les apps et les mails |
| GET | `/api/tenants/[tenantId]/billing-state` | `app/api/tenants/[tenantId]/billing-state/route.ts` | machine : état de facturation lu par une app signée |
| POST | `/api/tenants/retry` | `app/api/tenants/retry/route.ts` | écran : relance d'une app en échec depuis le tableau de bord ; équivalent admin : hub reconcile |
| POST | `/api/tenants/start` | `app/api/tenants/start/route.ts` | écran : première ouverture d'une app depuis le tableau de bord (l'espace naît) ; équivalent CLI : la première commande sur l'app |
| GET | `/api/tenants/status` | `app/api/tenants/status/route.ts` | écran : état d'ouverture des apps affiché au tableau de bord ; équivalent CLI : veridian hub mon_compte |
| GET | `/api/users/[userId]/mail-accounts` | `app/api/users/[userId]/mail-accounts/route.ts` | machine : comptes d'envoi lus par une app signée |
| POST | `/api/users/[userId]/mail-accounts/[accountId]/default` | `app/api/users/[userId]/mail-accounts/[accountId]/default/route.ts` | machine : compte d'envoi par défaut posé par une app signée |
| GET | `/api/users/by-email` | `app/api/users/by-email/route.ts` | machine : recherche par adresse, par une app signée |
| GET | `/api/vivant` | `app/api/vivant/route.ts` | machine : sonde de vie (Traefik, Nomad) |
| POST | `/api/webhooks` | `app/api/webhooks/route.ts` | machine : webhook Stripe, signé |
| POST | `/api/webhooks/notifuse` | `app/api/webhooks/notifuse/route.ts` | machine : webhook de Mail, signé |
| POST | `/api/webhooks/prospection` | `app/api/webhooks/prospection/route.ts` | machine : webhook de Prospection, signé |
| POST | `/auth/reset_password` | `app/(auth)/auth/reset_password/route.ts` | écran : réinitialisation du mot de passe par la personne |
| GET | `/connexion/[slug]` | `app/connexion/[slug]/route.ts` | écran : porte de connexion d'une organisation (/connexion/<alias>) |

## Outils de la porte MCP (`/api/mcp`)

Les outils de chaque app passent par `veridian <app> <outil>` ; leur liste vit dans l'app et se lit par `veridian <app>`.

| Outil | Description |
|---|---|
| `chercher_outils` | Trouve les outils des apps Veridian du compte pour un besoin (ex. « envoyer une campagne », « visites du site »). Rend des noms et une ligne chacun. |
| `decrire_outil` | Rend la description et le schéma des paramètres d'un outil trouvé par chercher_outils. |
| `executer_outil` | Exécute un outil d'une app Veridian au nom de l'utilisateur connecté. Lire d'abord ses paramètres avec decrire_outil. |
| `executer_programme` | Pour traiter beaucoup de lignes (extraire, filtrer, déplacer d'une app à l'autre) sans les lire une à une : exécute du JavaScript qui appelle les outils Veridian en boucle, et ne rend que la valeur de son return (16 000 caractères). Le code est le corps d'une fonction async. Il dispose de : await outil("<app>.<outil>", {arguments}) qui rend la donnée de l'outil ou lève une erreur ; sauver(etat) pour garder où on en est (petit, JSON) ; reprise, la valeur passée en paramètre ; journal(texte) ; await pause(ms). Ni réseau, ni fichiers, ni modules. Bornes : 45 s, 200 appels, 4 de front, 64 Mo, 1 Mo par réponse d'outil (paginer). Au-delà de 45 s, le programme est arrêté et la réponse rend la dernière valeur sauvée : relancer le même code avec reprise. Lire d'abord les outils avec decrire_outil, qui rend aussi leur signature TypeScript (outil("<app>.<outil>", {…}), avec la mention « à nommer dans autoriser » quand il le faut). Un outil qui modifie des données doit être nommé dans autoriser. Exemple : let i = reprise?.page ?? 0, n = reprise?.n ?? 0; for (;;) { const p = await outil("prospection.lister_epingles", {page: i}); if (!p.lignes?.length) return {n}; n += p.lignes.length; i++; sauver({page: i, n}); } |
| `hub.adresses_lister` | Mes adresses de connexion : l'adresse principale, si elle est prouvée, et les adresses secondaires prouvées. Lecture seule. |
| `hub.coffre_journal` | Le journal du coffre de mon organisation : qui a lu, posé ou retiré quoi, et quand. Jamais de valeur. Propriétaire ou admin seulement. Lecture seule. |
| `hub.coffre_lister` | Les secrets du coffre de mon organisation, avec leur nom, leur genre, leur app et les quatre derniers caractères. Jamais la valeur : elle ne sort d'aucun outil. Lecture seule. |
| `hub.coffre_retirer` | Retirer un secret du coffre de mon organisation, par son identifiant (rendu par hub.coffre_lister). Irréversible : poser le secret à nouveau passe par l'écran. Propriétaire ou admin seulement. |
| `hub.executer_programme` | Traiter en masse, en une fois et en boucle : extraire, importer, copier ou déplacer des milliers de lignes, contacts, prospects ou fiches d'une app à l'autre, par lots, par un petit programme JavaScript. À préférer dès que l'on répéterait le même outil. |
| `hub.federation_lister` | Le fournisseur de connexion de mon organisation relié à mon compte (SSO), par espace. Lecture seule. |
| `hub.gmail_essai` | Envoie un mail d'essai par mon compte Gmail, à mon adresse, pour vérifier que l'envoi fonctionne de bout en bout. |
| `hub.ia_branchements` | Les IA branchées à mon compte (fournisseur, modèle, quatre derniers caractères de la clé, date). Jamais la clé. Lecture seule. |
| `hub.integrations_lister` | Liaisons entre les apps de mon organisation (Prospection vers CRM, Mail vers CRM…) : sens, allumée (par défaut ou réglée) ou éteinte, qui l'a changée et quand, dernier passage, dernière erreur. |
| `hub.integrations_regler` | Allumer ou éteindre une liaison entre deux apps de mon organisation. Actives par défaut entre les apps ouvertes. Éteindre : direct, et cela tient. Rallumer une liaison jamais confirmée rend un lien que le propriétaire confirme dans Veridian. Propriétaire ou admin seulement. |
| `hub.invitation_revoquer` | Révoquer une invitation que j'ai envoyée à une autre app (elle expire aussitôt). Seul celui qui l'a envoyée peut la révoquer. Une invitation déjà acceptée ne se révoque pas. |
| `hub.methodes_connexion` | Les méthodes de connexion reliées à mon compte (Google, Microsoft, mot de passe). Aucun jeton n'est rendu. Lecture seule. |
| `hub.mon_compte` | Mon compte Veridian : adresse, espaces, plans, essai en cours, apps ouvertes à la connexion IA. |
| `hub.nom_modifier` | Changer le nom affiché de mon compte, dans les apps et dans les documents de mes organisations. Ne change jamais l'adresse : celle-ci se change à l'écran, avec une preuve récente. |
| `hub.organisation_compte_service_revoquer` | Révoquer un compte de service de mon organisation : ses jetons ne passent plus, immédiatement. Une ligne d'audit par révocation. Propriétaire ou admin seulement. |
| `hub.organisation_comptes_service` | Lister les comptes de service de mon organisation (nom, identifiant client, portées, création, dernier usage). Jamais de secret. Propriétaire ou admin seulement. |
| `hub.organisation_regler` | Régler mon organisation : type (individuel ou organisation), nom affiché, couleurs de marque. Même geste que /dashboard/organisation, sans le logo (il se pose à l'écran). Propriétaire ou admin seulement. Les apps ouvertes et leurs réglages restent à l'opérateur Veridian. |
