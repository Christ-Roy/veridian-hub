# Coffre : séparer la clé du chiffré (VER-284)

Ordre de Robert, relayé par la parente (11/12/2026). Décision d'architecture : **la clé et le chiffré ne vivent plus
au même endroit.** Aujourd'hui, un VPS compromis ou une sauvegarde volée de pg-saas livre tout : `VAULT_ENC_KEY` et les
scellés sont chez nous. C'est aussi une exigence de CASA (vérification Google des portées Gmail restreintes).

## Cible

- **Le Hub garde les droits** : qui lit quoi (identité, organisation, rôle, portées). Il reste le point d'entrée de l'écran et de l'API.
- **Le Worker `coffre-clients`** (`workers/coffre-clients/`) garde le chiffré (D1) et la clé maîtresse en **secret du Worker**.
  Le chiffrement et le déchiffrement se font DANS le Worker. La clé maîtresse ne sort jamais de Cloudflare.
- **Le Worker n'accepte que des jetons courts** : ES256, 5 minutes au plus, `iss` = le Hub, `aud` = `coffre`, vérifiés sur le
  JWKS du Hub (`https://app.veridian.site/.well-known/jwks.json`). Revendications : `veridian_org`, `scope`,
  `veridian_sujet` (`personne` ou `service`), `app` facultative.
- **Le Worker ne lit jamais une valeur pour une personne.** L'écran ne montre que les métadonnées. Une valeur ne sort que pour
  une app (ses seuls secrets) ou un compte de service.
- **Séparation physique** : la base D1 du Worker ne contient que des scellés `v3` ; la clé est dans le secret du Worker.
  Un dump de pg-saas ne contient plus aucune clé et, par construction, plus aucun scellé de clients (voir la preuve, plus bas).

## Chiffrement dans le Worker (enveloppe)

- Une **clé de données AES-256 neuve par secret** ; la valeur est chiffrée avec elle (AES-GCM, IV de 12 octets).
- Cette clé de données est **enveloppée** par la maîtresse (AES-GCM). Pourquoi l'enveloppe : la maîtresse peut tourner en
  ré-enveloppant les seules clés de données, sans relire les valeurs ; et la fuite d'une clé de données ne livre qu'un secret.
- Les **données associées** lient le tout à `org|nom` : une ligne copiée ou échangée dans D1 ne se déchiffre plus.
- Empreinte : HMAC-SHA256 dont la clé est dérivée de la maîtresse (HKDF, contexte séparé). Sans la maîtresse, une base volée ne
  permet pas de vérifier une valeur devinée.
- Format : `v3.<iv_enveloppe>.<cle_enveloppee>.<iv_valeur>.<chiffre_valeur>`.
- **La maîtresse doit exister en deux endroits sûrs, hors de pg-saas et hors de Nomad**, sinon la perte d'un seul fichier perd tous
  les secrets. Ops la génère et la range au coffre opérateur ; elle n'est jamais écrite dans le dépôt.

## Qui obtient quel jeton

Le Hub émet, Worker vérifie. Module : `lib/coffre/jeton-coffre.ts`.

| Appelant | Qui le vérifie | Portées | Limite |
|---|---|---|---|
| Écran (personne connectée) | rôle à l'instant (`roleAuHub`) | lecture pour tout membre ; écriture et journal pour propriétaire ou admin | espace vivant |
| App signée §6.1 (`POST /api/coffre/app`) | signature de l'app | `coffre:lecture` seulement | ses secrets (`app` du jeton) ; espace vivant |
| Compte de service (VER-283) | portées accordées au compte (`ComptesService`) | celles accordées, pas davantage | compte actif |

- **Révocation** : une organisation suspendue ou supprimée, une personne retirée ou un compte retiré ne reçoit plus de jeton.
  Un jeton déjà émis vit au plus 5 minutes. Faire tourner la clé du Hub (`MCP_SIGNING_JWK`) retire l'ancienne du JWKS : elle ne
  vaut plus au plus tard à l'expiration du JWKS mémorisé par le Worker (5 minutes). Testé : `__tests__/coffre-clients/worker.test.ts`
  (révocation) et `__tests__/lib/coffre/service.test.ts` (espace suspendu, retrait de membre).
- **Compte de service (VER-283)** : l'échange RFC 8693 (`audience=coffre`) passe par `echangeurRfc8693`
  (`lib/coffre/jeton-coffre.ts`). **Tant que `lib/mcp/echange.ts` n'est pas fusionné, cet échange lève `echange_non_raccorde` : aucun
  jeton de service n'est émis.** C'est le seul comportement sûr sans l'échange.
- **Site hébergé sur Cloudflare** (Workers, Pages) : il lit DIRECTEMENT au Worker avec un jeton de service, sans passer par le Hub.
  Forme : `GET /secrets/valeur?nom=…` avec `Authorization: Bearer <jeton>`. Ce chemin dépend de VER-283 et n'est pas actif.

## Décisions de la phase 2 (A, B, C)

- **A. Le Hub lit ses secrets avec un jeton `hub`.** Il signe pour lui-même un jeton de 5 minutes, `veridian_sujet: "hub"`, avec
  `veridian_org` = l'organisation du secret. Émis UNIQUEMENT par le code serveur (`jetonHubPour`, lib/coffre/jeton-coffre.ts).
  Aucune route ne le rend : contrat `__tests__/contrat/coffre-hub-jamais-rendu.test.ts`.
- **B. Les secrets de la plateforme** (clients OIDC du Hub, et tout secret sans organisation) vont dans `veridian_org: "plateforme"`.
  Le Worker n'accepte cette organisation que d'un jeton `hub` : une personne, une app ou un compte de service reçoit
  `organisation_reservee` (401). Testé : `__tests__/lib/coffre/secrets.test.ts`.
- **C. Genres ouverts.** Le Worker et le Hub valident une forme (`^[a-z][a-z0-9-]{1,39}$`), pas une liste figée. Genres de
  référence : `cle-ia`, `jeton-fournisseur`, `client-connecteur`, `secret-idp`, `abonnement-evenement`, `client-oidc`, `autre`.

### Patron de portage d'une table (lire ceci avant de porter un module)

1. Le module n'appelle que `lireSecret` / `ecrireSecret`, via le port `SecretsHub` (lib/coffre/secrets.ts). Jamais Prisma pour une valeur.
2. Lecture : `lireAvecRepli({ table, worker, legacy })` (lib/coffre/bascule.ts). Le Worker d'abord ; le repli journalise `[coffre][legacy]`. Worker non câblé ou injoignable (`coffre_indisponible`, et lui seul) : la lecture retombe sur la colonne et l'écriture y garde le secret chiffré, pour que le code puisse partir en prod avant le Worker (11/12, gabarit `evenement_abonnement`).
3. Écriture : `secrets.ecrire(org, nom, genre, valeur)` seulement. La colonne chiffrée n'est plus écrite (on met `''`).
4. Organisation : `tenantId` si le secret appartient à un espace ; `plateforme` sinon (décision B).
5. Nom du secret : déterministe et sans caractère libre (ex. `abo-<sha256 tronqué>`, lib/evenements/abonnement.ts).
6. Migration : une définition `TableMigration` dans `scripts/coffre-migrer/<table>.ts` (lignes, identifiant, organisation, nom, genre,
   déchiffrement legacy, vidage), enregistrée dans `scripts/coffre-migrer.ts`. Un fichier par table, aucun conflit entre agents.
7. Le moteur (`scripts/coffre-migrer/moteur.ts`) fait le reste : écrit, RELIT, vide seulement si identique, idempotent, `--dry-run`.
8. Tests : le module contre `secretsMemoire()` (__tests__/lib/coffre/secrets-memoire.ts), la table contre un Prisma factice, et
   le chemin réel contre le Worker en processus. Un sabotage par module, vu rouge puis vert.
9. Retrait : quand `[coffre][legacy]` tombe à zéro pendant 24 h, la colonne n'est plus lue et sa migration Prisma peut partir.
10. Ne jamais journaliser une valeur, ni dans le repli, ni dans le rapport du migrateur.

## Routes du Worker

| Route | Portée | Effet |
|---|---|---|
| `GET /secrets` | lecture | liste sans valeur (une app ne voit que les siens) |
| `GET /secrets/valeur?nom=` | lecture | la valeur (personne : refusé ; app : ses secrets) |
| `POST /secrets` | écriture | poser |
| `PUT /secrets/:id` | écriture | faire tourner (une valeur identique est refusée) |
| `DELETE /secrets/:id` | écriture | supprimer |
| `GET /audit?limite=` | gestion | journal (qui, quand, organisation, nom, app, action ; jamais de valeur) |

Chaque écriture, lecture et suppression s'audite **avant** que la valeur soit rendue (table `audit`). Le Hub lit le journal pour
l'écran (`GET /api/coffre/audit`, propriétaire ou admin).

## Alerte de volume anormal

Le Worker compte les lectures de valeur par organisation et par heure (table `compteurs_lecture`). Au-delà de
`SEUIL_LECTURES_HEURE` (500 par défaut), il appelle **une fois par heure** `POST /api/coffre/alerte` du Hub, signé en HMAC-SHA256
de `${horodatage}.${corps}` avec `COFFRE_ALERTE_SECRET` (secret du Worker, à poser aussi dans `nomad/jobs/hub`). Le Hub vérifie la
signature et la fraîcheur (5 minutes), puis émet `flux=alerte`, `evenement=coffre.lecture_anormale`, `impact=client`, gravité
`erreur` (lib/notifications/alerte.ts). Le corps ne porte aucune valeur ni adresse.
Limite connue : si l'envoi échoue, l'heure reste marquée et l'alerte est perdue pour cette heure ; le journal d'erreur le dit sans secret.

## Stockage et Hub

- `lib/coffre/magasin.ts` : le port `CoffreClients` (ce que le Hub demande au Worker) et les espaces.
- `lib/coffre/magasin-cloudflare.ts` : le client HTTP du Worker. Chaque appel porte un jeton déjà émis.
- `lib/coffre/magasin-prisma.ts` : espaces et rôles (la base du Hub), lecture de l'ancien coffre **pour la migration seulement**.
- `lib/ia/coffre.ts` reste une façade sur `lib/coffre/chiffre.ts` (format `v1`, `v2`). Cette primitive ne sert plus qu'à déchiffrer
  l'ancien coffre pendant la migration, et aux modules qui n'ont pas encore été portés (voir l'inventaire).

## Inventaire des secrets chiffrés au repos (état au 11/12/2026)

Source : `prisma/schema.prisma` et les modules qui chiffrent. **Nombre de lignes : non mesuré depuis ce worktree** (pas d'accès à
pg-saas). Ops le relève avec la requête indiquée, avant toute migration.

| Table, colonne | Module qui chiffre | Nature | Migré par | Statut |
|---|---|---|---|---|
| `ia_branchements.cle_scellee` | `lib/ia/branchements.ts` | clé d'IA d'une PERSONNE (pas d'organisation) | Worker sous `plateforme`, nom `ia-<sha256(hubUserId, fournisseur)>`, genre `cle-ia` ; empreinte et fin restent en base | **sans repli (12/12), colonne retirée** (migration `20261212030000_coffre_sans_repli`) |
| `tenant_idps.secret_chiffre` | `lib/federation/idp.ts` | secret client OIDC du fournisseur d'identité d'une organisation (SAML : aucun secret) | Worker sous l'organisation, nom `idp-<sha256(tenantId)>`, genre `secret-idp` | **sans repli (12/12), colonne retirée** (migration `20261212030000_coffre_sans_repli`) |
| `connecteur_clients.secret_chiffre`, `gestion_chiffre` | `lib/connecteurs/oauth.ts` | notre client OAuth chez un service, et notre jeton de gestion | Worker, organisation `plateforme`, genre `client-connecteur`, noms `cc-<empreinte>-secret|gestion-<version>` ; **colonne = marque de version** | **sans repli (12/12)** ; colonne conservée (marque, voir « Colonnes-marques ») |
| `connexions_externes.acces_chiffre`, `refresh_chiffre`, `attente_chiffre` | `lib/connecteurs/coffre.ts` | jetons personnels Gmail, Microsoft, Infomaniak | Worker, organisation `plateforme`, genre `jeton-fournisseur`, noms `cx-<empreinte>-jetons|attente-<version>` ; **colonnes = marques de version** | **sans repli (12/12)** ; colonnes conservées (marques, voir « Colonnes-marques ») |
| `fournisseur_connexions.acces_chiffre`, `refresh_chiffre` | `lib/fournisseurs/connexion.ts` | jetons du tenant chez Microsoft, Google, Infomaniak | Worker, organisation = `tenantId`, genre `jeton-fournisseur`, nom `fx-<empreinte>-<version>` ; **colonnes = marques de version** | **sans repli (12/12)** ; colonnes conservées (marques, voir « Colonnes-marques ») |
| `evenement_abonnements.secret_chiffre` | `lib/evenements/abonnement.ts` | secret Standard Webhooks d'une source d'événements | Worker sous l'organisation, nom `abo-<sha256>`, genre `abonnement-evenement` | **sans repli (12/12), colonne retirée** (migration `20261212030000_coffre_sans_repli`) |
| `oidc_clients.secret_chiffre` | `lib/oidc/secrets-clients.ts` | secrets des clients OIDC du Hub (nos apps) | **reste au Hub** (décision du 12/12, ci-dessous) | hors coffre |
| Cookies : flux OIDC, SAML, connecteurs, premier accès | `lib/federation/{oidc,saml,premiere}.ts`, `lib/connecteurs/oauth.ts` | état de flux de quelques minutes, **dans des cookies**, pas en base | aucune migration : ils ne sont pas dans le dump | à re-clé avant le retrait de `VAULT_ENC_KEY` |

**Colonnes versionnées** (`lib/coffre/versions.ts`, pour les trois tables ci-dessus) : ces colonnes sont comparées avant d'écrire
(`WHERE acces_chiffre = <lu>`). Elles ne portent donc plus le secret mais une marque `coffre:<version>`, et le Worker garde le secret
sous `<nom>-<version>` (JSON). Chaque écriture crée une version neuve ; le perdant d'une course retire la sienne, le gagnant retire
l'ancienne. La version `m0` est celle du migrateur. Lecture : marque, le Worker seul ; sinon Worker (`m0`) puis colonne chiffrée
(`[coffre][legacy]`). Worker absent (`coffre_indisponible`) : écriture dans l'ancienne colonne chiffrée, comme avant. Toute autre
erreur remonte. Doute : `SecretsHub.ecrire` liste tout le coffre de l'organisation à chaque nouveau nom, donc coûteux pour `plateforme`
quand les connexions de personnes seront nombreuses.

Requête de comptage pour ops (lecture seule) :

```sql
SELECT 'ia_branchements', count(*) FROM hub_app.ia_branchements
UNION ALL SELECT 'tenant_idp', count(*) FROM hub_app.tenant_idp
UNION ALL SELECT 'connecteur_clients', count(*) FROM hub_app.connecteur_clients
UNION ALL SELECT 'connexion_externe', count(*) FROM hub_app.connexion_externe
UNION ALL SELECT 'fournisseur_connexions', count(*) FROM hub_app.fournisseur_connexions
UNION ALL SELECT 'evenement_abonnement', count(*) FROM hub_app.evenement_abonnement
UNION ALL SELECT 'oidc_clients', count(*) FROM hub_app.oidc_clients
```

**Deux règles apprises au portage de `ia_branchements` et `tenant_idp`** :
- Un secret qui appartient à une personne et non à un espace (clé d'IA) va sous `plateforme`, nom dérivé de la personne et de l'objet. Limite : le Worker ne cloisonne plus par organisation pour ces clés, seul le jeton `hub` les lit.
- Une révocation efface aussi le secret du Worker (`SecretsHub.supprimer`, facultatif). `coffreIndisponible` couvre aussi `cle_absente` (le Hub sans clé de signature ne peut pas atteindre le Worker : repli, pas erreur). Restes : `oublierCompte` et la suppression d'un tenant ne purgent pas encore le secret IdP au Worker (inerte, la ligne n'existe plus).

### Décision du 12/12 (parente) : `oidc_clients` reste au Hub

Les secrets des clients OIDC sont les NÔTRES (CRM, Notifuse, Prospection…), pas ceux des clients. Qui tient la machine du Hub tient
déjà le fournisseur d'identité : les déporter n'apporte rien, et chaque échange de jeton dépendrait de Cloudflare.
La preuve sur le dump les **compte à part** (`horsCoffre`), sans les compter comme un échec ; tout autre secret déchiffrable, si.

### Décision du 12/12 (parente) : le repli n'est qu'une étape

Une fois la migration des données prouvée en prod :
1. retirer le repli du code (`lireAvecRepli`, l'écriture `[coffre][legacy]` de chaque module porté) ;
2. vider les anciennes colonnes, puis les supprimer par migration Prisma (corps du commit : « Existing tenants: »).
Sans cela, le dump pg-saas garde des secrets déchiffrables. La preuve le vérifie explicitement : `COLONNES_LEGACY` de
`scripts/preuve-coffre-dump.mjs` doit compter **0 valeur non nulle** (une colonne supprimée du dump compte pour 0).

### Décision du 12/12 (agent de portage) : le repli est retiré du code

- Lecture : le Worker seul. Écriture : le Worker seul. Un Worker absent ou muet lève `coffre_indisponible` (routes IA : 503) ; plus jamais
  d'écriture dans une colonne chiffrée. `lireAvecRepli`, `[coffre][legacy]` et les appels `chiffrer` des modules portés sont retirés.
  Les cookies de flux (OIDC, SAML, connecteurs, premier accès) gardent `lib/ia/coffre.ts` : ce sont eux que la re-clé vise.
- Migration `20261212030000_coffre_sans_repli` : retire `ia_branchements.cle_scellee`, `tenant_idps.secret_chiffre`,
  `evenement_abonnements.secret_chiffre`. Tables réelles : `tenant_idps`, `connexions_externes` (le schéma les mappe ainsi).
- Le migrateur `scripts/coffre-migrer.ts` (et `scripts/coffre-migrer/`, son build `build:scripts`, sa ligne Dockerfile, ses tests)
  est retiré : la migration des données est faite (12/12), il n'a plus de colonne à lire pour les trois tables retirées.

### Colonnes-marques : ce qui reste, et pourquoi elles ne sont pas retirées

`connexions_externes` (`acces_chiffre`, `refresh_chiffre`, `attente_chiffre`), `fournisseur_connexions` (`acces_chiffre`, `refresh_chiffre`)
et `connecteur_clients` (`secret_chiffre`, `gestion_chiffre`) ne portent plus qu'une MARQUE `coffre:<version>`. Cette marque est la seule
clé qui dit au Worker quelle version lire, et elle sert de jeton de comparaison (`WHERE acces_chiffre = <lu>`). Chaque renouvellement pose une
version neuve : la marque d'une connexion en service ne vaut donc plus `coffre:m0` depuis le premier renouvellement. **La retirer sans une
autre clé de version casserait toutes les connexions en service** (aucune ligne ne saurait plus quelle version lire). Ces colonnes restent
jusqu'à une décision : une colonne `coffre_version` (copie des marques, puis retrait) ou une version déterministe avec compteur.

## Ce qui reste (et pourquoi la clé n'est pas encore retirée)

`VAULT_ENC_KEY` ne peut pas être retirée tant que les modules du tableau ci-dessus lisent leurs colonnes avec elle. La retirer
maintenant casserait les branchements IA, les connexions Gmail et Microsoft, les fournisseurs d'identité et les abonnements.
Ordre proposé, chaque étape mesurée avant la suivante :

1. VER-283 fusionné (jeton de compte de service, échange RFC 8693).
2. Porter `connexion_externe` et `fournisseur_connexions` (CASA), puis `tenant_idp`, `ia_branchements`, `connecteur_clients`, `evenement_abonnement`.
3. Re-clé des cookies de flux sur une clé dédiée (pas `VAULT_ENC_KEY`). Code prêt (`FLUX_COOKIE_KEY`, section « Bascule des cookies de flux ») ; la bascule reste à faire par ops.
4. Migration des données (`scripts/coffre-migrer.ts`, étendue à chaque table), puis preuve à zéro.
5. Retrait du repli dans le code, puis migration Prisma séparée, « à appliquer après la migration des données » : vidage et suppression des colonnes chiffrées (la table `coffre_secrets` du premier dessin n'a jamais été déployée : retirée de la branche le 11/12).
6. Retrait de `VAULT_ENC_KEY` du job Nomad (ops).

L'étape 5 n'est pas écrite : elle serait fausse aujourd'hui.

## Bascule des cookies de flux (`FLUX_COOKIE_KEY`)

Les scellés de flux (cookies de fédération OIDC et SAML, première entrée, connecteurs, fournisseurs d'identité) sont dans
`lib/ia/coffre.ts`. Ils ne sont jamais en base. Le préfixe du scellé dit quelle clé l'a posé, sans essai aveugle :

| Préfixe | Clé | Usage |
|---|---|---|
| `f1.` | `FLUX_COOKIE_KEY` (≥ 32 caractères) | scellé dès qu'elle est posée |
| `v1.` | `VAULT_ENC_KEY` (ancienne) | lu seulement tant que `VAULT_ENC_KEY` est posée ; journal `[cookie-flux][ancienne-cle]` à chaque ouverture |

Sans `FLUX_COOKIE_KEY` : scellé `v1.` comme avant. Posée mais trop courte : refus net, jamais de repli sur l'ancienne.
Un scellé `v1.` sans `VAULT_ENC_KEY` est refusé (`CoffreIndisponible`, attrapé par chaque appelant : refus, pas d'erreur non gérée).
Tests : `__tests__/lib/ia/coffre.test.ts` (bascule vers FLUX_COOKIE_KEY).

**Durée de vie maximale d'un cookie de flux, mesurée dans le code (au 12/12) :**

| Cookie | `maxAge` | Fichier:ligne |
|---|---|---|
| `veridian-premiere-entree` (première entrée, scellé `premiere`) | **900 s (15 min)** | `lib/federation/conclure.ts:106` (`PREMIERE_S` = `15 * 60`, `lib/federation/premiere.ts:25`) |
| `veridian-federation` (OIDC, adresses) | 600 s | `lib/federation/depart.ts:18`, `app/api/account/adresses/route.ts:74` (`TRANSACTION_S`) |
| `veridian-federation-saml` | 600 s | `lib/federation/depart.ts:15` (`TRANSACTION_S`) |
| `veridian-federation-saml-suite` | 60 s | `app/api/auth/federation/saml/route.ts:38` (`SUITE_S`) |
| `veridian-connecteur` | 600 s | `app/api/connecteurs/route.ts:62` (`TRANSACTION_CONNECTEUR_S`) |

Le `state` du fournisseur d'identité (`lib/fournisseurs/connexion.ts`, `TRANSACTION_S`) ne vit pas dans un cookie : il voyage
dans l'URL d'autorisation, valable 600 s par son `exp`. Aucun cookie de flux ne dépasse **900 s**.

**Délai avant de retirer `VAULT_ENC_KEY` : 900 s après la fin du redémarrage roulant** (le dernier scellé `v1.` émis par
une instance encore sur l'ancien code), donc 20 min de marge conseillées.

### Procédure (ops, avec Robert)

1. Poser `FLUX_COOKIE_KEY` dans `nomad/jobs/hub` (`openssl rand -hex 32`, rangée au coffre opérateur, jamais dans le dépôt).
   Le job la rend seulement si elle est posée (`{{ with .FLUX_COOKIE_KEY }}`). Staging d'abord si on veut une répétition.
2. Redémarrage roulant : `scripts/redemarrer-roulant.sh` (ou `nomad-v run hub` par la CI).
3. Cas 76 AVANT : `SSO_COOKIE_ETAPE=avant bash scripts/test-systeme-sso.sh 76-` (démarre le parcours, garde l'état dans `.run/cookie-flux.json`).
   Le cookie de flux est scellé `f1.` si la bascule est faite, `v1.` sinon : le résultat l'écrit.
4. Cas 76 APRÈS : `SSO_COOKIE_ETAPE=apres bash scripts/test-systeme-sso.sh 76-` (le parcours doit aboutir : `federation=reliee`).
   Un cookie `v1.` démarré avant la bascule doit donc encore s'ouvrir ; le journal `[cookie-flux][ancienne-cle]` le montre.
5. Attendre 900 s après la fin du redémarrage roulant, puis vérifier **zéro** `[cookie-flux][ancienne-cle]` sur cette durée :
   `obs search '[cookie-flux][ancienne-cle]'` (Loki). Une seule occurrence = un cookie encore à l'ancienne clé : attendre et recompter.
6. Retirer `VAULT_ENC_KEY` du job Nomad (ops), puis la lecture `v1.` (branche `VERSION` de `lib/ia/coffre.ts`, la double lecture)
   dans une PR de code à part, avec la preuve à zéro de l'étape 5 en tête du corps de commit.
7. Vérifier qu'un cookie `v1.` est refusé net une fois la clé retirée (test de contrat, déjà couvert par `coffre.test.ts`).

`empreinte()` de `lib/coffre/chiffre.ts` n'a aucun appelant en production (seul son test l'utilise) : rien de persisté ne dépend
de `VAULT_ENC_KEY` par cette voie. Elle peut partir avec la clé, sans migration.

## Migration (script)

`scripts/coffre-migrer.ts` (non lancé, à lancer par Robert et ops). Pour chaque ligne : déchiffrer au Hub, écrire au Worker si le nom n'y
est pas, **relire** la valeur au Worker, et n'effacer la ligne chiffrée que si la relecture est identique. Une seconde passe ne crée rien
en double. Une divergence n'efface rien. Testé contre le Worker en processus : `__tests__/lib/coffre/migration.test.ts`
(migration, idempotence, scellé illisible, relecture divergente, Worker sabotée). **Il s'arrête avec le code 2 sans jeton de service
(VER-283)** : aucun faux succès.

## Preuve à zéro (outil)

`scripts/preuve-coffre-dump.sh` : prend un dump du schéma `hub_app` (ou lit un fichier) et tente de déchiffrer tout ce qui ressemble
à un scellé (`v1`, `v2`, et les colonnes OIDC), avec ce qui reste sur nos serveurs : `VAULT_ENC_KEY_ANCIENNE` si on la garde pendant la
bascule, et `AUTH_SECRET`. Il n'affiche ni n'écrit aucune valeur, seulement des comptes.
- Sortie `0` : zéro secret déchiffrable. Sortie `1` : au moins un (épreuve rouge). Sortie `2` : non abouti.
- **Il refuse de conclure sans avoir d'abord déchiffré un canari fabriqué avec chaque clé** : un zéro sans cette épreuve serait vide.
- Épreuve : `__tests__/scripts/preuve-coffre-dump.test.ts` (rouge avec un scellé legacy déchiffrable ; vert sans ; secret OIDC compté ; non abouti sans clé).
- **Avant la migration, la preuve doit sortir `1`** : c'est l'épreuve qu'elle a bien quelque chose à trouver.

## Commandes (à lancer par ops, avec Robert)

Rien n'est déployé par l'agent. Le `database_id` n'est pas dans le dépôt : `wrangler.jsonc` porte le marqueur `__COFFRE_D1_ID__`.

```sh
# 1. Base D1 (une fois)
ops wrangler d1 create coffre-clients
# 2. Renseigner database_id dans une COPIE locale de wrangler.jsonc (ne pas committer l'identifiant)
# 3. Schéma
ops wrangler d1 migrations apply coffre-clients --remote --config <copie de wrangler.jsonc>
# 4. Secrets du Worker (générés par ops, rangés au coffre opérateur, jamais dans le dépôt ni dans pg-saas)
openssl rand -base64 32 | ops wrangler secret put COFFRE_MAITRE --config <copie de wrangler.jsonc>
openssl rand -base64 32 | ops wrangler secret put COFFRE_ALERTE_SECRET --config <copie de wrangler.jsonc>
# 5. Déploiement
ops wrangler deploy --config <copie de wrangler.jsonc>
```

Variables du Hub à poser par ops dans `nomad/jobs/hub` : `COFFRE_WORKER_URL` (URL du Worker) et `COFFRE_ALERTE_SECRET` (même valeur que
le secret du Worker). Le test `__tests__/contrat/variables-job.test.ts` les liste comme « à câbler » tant que ce n'est pas fait.

## Estimation de volume face aux inclus (Workers Paid)

Hypothèses, à réviser avec les chiffres réels : 3 apps, au plus 5 000 lectures de valeur par jour (large), 20 000 requêtes par jour
au total, 10 000 secrets au plus, une écriture d'audit par lecture et par écriture, trois écritures par lecture (audit, compteur,
usage), 150 octets par ligne d'audit.

| Poste | Estimation | Inclus (Workers Paid) | Dépassement ? |
|---|---|---|---|
| Requêtes Worker | 20 000/j, soit 0,6 M/mois | 10 M/mois | non (6 %) |
| Lignes lues D1 | environ 3 par requête, soit 2 M/mois | 25 milliards/mois | non |
| Lignes écrites D1 | 3 par lecture, 15 000/j, soit 0,45 M/mois | 50 M/mois | non |
| Stockage D1 (audit en croissance) | 150 000 lignes/mois, soit 1,8 M/an, environ 0,4 Go/an | 5 Go | non sur 12 ans à ce rythme (vérifier l'an 2) |
| Stockage D1 (secrets) | 10 000 lignes, quelques Mo | 5 Go | non |

**Aucun poste ne dépasse l'inclus.** Les quotas D1 et Workers cités sont ceux que la parente a donnés pour le compte Workers Paid ;
les limites D1 détaillées (lignes lues, stockage) sont à vérifier sur la page tarifaire avant le déploiement. Si un poste réel
dépasse l'inclus, même de 1 €, on s'arrête et on le dit.

## Ce qui reste hors du coffre Hub

- Les clés racine de Veridian (coffre opérateur `veridian-coffre`, signature biométrique) : séparé, non touché, son code de signature n'est pas réutilisé.
- Les secrets d'infrastructure (Nomad, Tailscale, SSH) dans `~/credentials`, hors dépôt.
- Les secrets des clients OIDC du Hub, dans l'attente de la décision ci-dessus.
- Tout ce qui est dans l'inventaire comme « non porté ».
