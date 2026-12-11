# Coffre : où vivent les secrets des clients (VER-284)

Demande de Robert du 11/12/2026, relayée par la parente : « qu'on ait notre système de coffre-fort centralisé ».
Ce document porte la décision, son architecture et ses conditions. La session Hub y ajoutera la mesure de panne et de
restauration après la prod.

## La décision

**Le coffre des secrets des clients vit au Hub**, dans la base Postgres `pg-saas` (schéma `hub_app`, table `coffre_secrets`),
chiffré au repos par `VAULT_ENC_KEY` (Nomad Variable `nomad/jobs/hub`). Le coffre opérateur (`~/veridian-coffre`, Cloudflare)
reste celui des clés racine de Veridian.

Pourquoi au Hub, et pas dans un coffre Cloudflare :

- **Le Hub détient déjà les droits et l'identité.** Qui est membre de quelle organisation, qui peut écrire, quelle app a
  le droit de lire quoi : tout cela est déjà écrit au Hub. Un second coffre impose une seconde autorité de droits, qui
  dérivera tôt ou tard de la première (le principe du 06/11 : « plusieurs sources faisaient dériver comptes et plans »).
- **On évite une seconde dépendance sur le chemin des apps.** Les apps appellent déjà le Hub, signées (§6.1). Un coffre
  distinct ajouterait un saut réseau, une seconde clé à faire tourner et un second point de panne sur chaque lecture.
- **La latence est équivalente.** Mesurée depuis ovh-prod le 11/12/2026 vers 19:50, 20 appels chacun :

| Chemin | Médiane | 95e centile |
|---|---|---|
| Hub (`POST /api/coffre/app`) | 92 ms | 121 ms |
| Worker Cloudflare | 102 ms | 135 ms |

Le Hub n'est pas plus lent, et il évite le saut supplémentaire.

Ce qui reste au coffre opérateur : les clés racine de Veridian (signature, comptes d'infrastructure, clés de l'opérateur).
Elles ne concernent aucun client et ne doivent pas dépendre du Hub : un Hub en panne ne doit pas couper l'accès de Robert à
sa propre infrastructure.

## Ce que le coffre contient

Un secret = un nom, un type (`cle-ia`, `jeton-fournisseur`, `cle-api-app`, `autre`), une app facultative, la fin de la valeur
(4 caractères), une empreinte, les dates de création, de rotation et de dernier usage, et l'auteur. **La valeur n'est jamais
renvoyée** : ni en liste, ni à la création, ni dans un journal.

## Chiffrement

- AES-256-GCM, IV aléatoire de 12 octets par chiffrement, étiquette GCM vérifiée au déchiffrement.
- Clé dérivée de `VAULT_ENC_KEY` par HKDF-SHA256 avec un **contexte par genre** (`veridian-hub/coffre/<genre>/v2`) : le scellé
  d'une clé d'IA ne s'ouvre pas avec le contexte d'un jeton fournisseur.
- Format `v2.<iv>.<etiquette>.<chiffre>`. Empreinte : HMAC-SHA256 dont la clé est dérivée de `VAULT_ENC_KEY`, donc un vol de la
  base seul ne permet pas de vérifier une valeur devinée.
- Code : `lib/coffre/chiffre.ts`. `lib/ia/coffre.ts` devient une façade (format `v1`, contexte historique, inchangé pour ses appelants).

## Stockage interchangeable

Le service ne parle à aucune base. Il passe par trois ports définis dans `lib/coffre/magasin.ts` :

- `MagasinCoffre` : `inserer`, `trouver`, `lister`, `mettreAJour`, `supprimer`, `marquerUsage`. Il ne voit **que des scellés** :
  le chiffrement reste au-dessus, dans `lib/coffre/service.ts`. Un magasin ne voit jamais une valeur en clair.
- `JournalCoffre` : l'audit, sans valeur.
- `EspacesCoffre` : l'espace est-il vivant, et quel rôle la personne y a.

Implémentations : `magasin-prisma.ts` (**par défaut**, injectée par `portsParDefaut()`) et `magasin-memoire.ts` (tests). Une
autre base se branche en écrivant un nouveau `magasin-*.ts` : rien d'autre ne bouge.

Garde de contrat : `__tests__/contrat/coffre-sans-prisma.test.ts`. Aucun fichier de `lib/coffre/` hors `magasin*.ts` n'importe
`@prisma/client` ni `@/lib/prisma`. Le service complet est testé contre le magasin en mémoire, avec les mêmes gardes
(isolement tenant, rôle, périmètre d'app, audit).

## Ce qui n'est PAS migré

Les clés d'IA déjà rangées (table `ia_branchements`) et les jetons des connecteurs (connexions externes, table
`fournisseur_connexions` pour les fournisseurs) restent chiffrés comme avant, avec le contexte `v1` de leur usage. **Aucune
migration forcée** : elle casserait les branchements en cours si elle échouait à moitié, et elle n'apporte rien à la sécurité
tant que le contexte par usage reste en place. Une migration idempotente pourra venir plus tard, tenant par tenant, si Robert
le demande.

## Accès

| Qui | Lit | Écrit |
|---|---|---|
| Membre de l'organisation (session Hub) | la liste, sans valeur | rien |
| Propriétaire ou administrateur (session Hub) | la liste | poser, faire tourner, supprimer |
| App signée (§6.1, `POST /api/coffre/app`) | un secret de **son** app, dans un espace vivant | rien |
| Serveur (lecture explicite, `lireClair`) | le secret d'un tenant donné | rien |
| Site hébergé sur Cloudflare, jeton machine (**à venir**, voir ci-dessous) | un secret du compte de service, portée `coffre:lecture` | rien |

- Un tenant ne voit jamais le secret d'un autre : toute recherche passe par le couple (tenant, identifiant).
- Un tenant suspendu ou supprimé ne livre plus rien à son app.
- Une requête venue d'un autre site est refusée (`refusSiCroisee`).
- Chaque lecture et chaque écriture écrit une ligne `auditLog` (`coffre.pose`, `coffre.rotation`, `coffre.suppression`,
  `coffre.lecture`, `coffre.lecture_app`) avec le nom, le type et l'auteur, **jamais la valeur**. Une lecture dont l'audit échoue
  ne rend rien.

## Routes

- `GET /api/coffre?tenant=` : la liste.
- `POST /api/coffre` : poser (réponse : métadonnées seules).
- `PUT /api/coffre/:id` : faire tourner (`{ tenant, valeur }`). Une valeur identique est refusée.
- `DELETE /api/coffre/:id?tenant=` : supprimer.
- `POST /api/coffre/app` : lecture par une app signée (`{ tenant, nom }`).

Écran : `/dashboard/coffre`, entrée « Coffre » du menu. Contrôle de contrat : `__tests__/contrat/coffre-sans-valeur.test.ts`.

## Lecture par un site hébergé hors du Hub (à venir)

Un site hébergé sur Cloudflare Workers ou Pages doit pouvoir lire ses secrets. Condition posée par la parente : la lecture se
fait par un **jeton machine de compte de service** (VER-283), jamais par la session d'une personne.

- Forme prévue : `GET /api/coffre/lire?nom=…`, avec `Authorization: Bearer mcps_…`.
- Portée exigée : `coffre:lecture`. Sans elle, refus. Le jeton ne lit que les secrets de son propre tenant et de son app.
- Chaque lecture s'audite comme `coffre.lecture_app`, avec l'identité du compte de service.
- **Statut : à venir.** La session Hub branchera cette lecture après la fusion de VER-283. Rien de ce qui précède n'est
  encore en place pour ce chemin.

## Ce que la session Hub doit mesurer avant de dire « prouvé »

- La panne : Hub arrêté ou base injoignable → l'app doit tomber en repli propre, sans fuite ni valeur de remplacement.
- La restauration : un secret restauré depuis la sauvegarde se déchiffre avec la même `VAULT_ENC_KEY`.
- Un parcours réel : poser un secret dans l'écran, le lire depuis une app signée, le tourner, vérifier que l'ancienne valeur n'est
  plus servie, puis supprimer. Chaque étape vérifiée dans le navigateur et dans l'audit.
- La lecture par jeton machine, une fois VER-283 fusionné.

## Ce qui reste hors du coffre Hub

- Les clés racine de Veridian (coffre opérateur, signature biométrique, décision du 06/12).
- Les secrets d'infrastructure (Nomad, Tailscale, SSH) : ils restent dans `~/credentials`, hors dépôt.
- Les valeurs des clients qui sont déjà dans une app (CRM, Notifuse) tant qu'elles n'ont pas été rebranchées par l'écran.
