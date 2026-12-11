# Coffre : où vivent les secrets des clients (VER-284)

Demande de Robert du 11/12/2026, relayée par la parente : « qu'on ait notre système de coffre-fort centralisé ».
Ce document porte la décision et l'architecture. Les chiffres de latence et de panne viendront de la session Hub, après la prod.

## La décision

**Le coffre des secrets des clients vit au Hub**, dans la base Postgres `pg-saas` (schéma `hub_app`, table `coffre_secrets`),
chiffré au repos par `VAULT_ENC_KEY` (Nomad Variable `nomad/jobs/hub`). Le coffre opérateur (`~/veridian-coffre`, Cloudflare)
reste celui des clés racine de Veridian.

Pourquoi au Hub et pas chez Cloudflare :

- **Le Hub est déjà la source des utilisateurs et des organisations.** Un secret appartient à un tenant ; le contrôle d'accès
  (membre, propriétaire, admin, app signée) est déjà écrit là. Un second coffre impose une seconde autorité de droits, donc une
  dérive (le principe du 06/11 : « plusieurs sources faisaient dériver comptes et plans »).
- **La base est déjà sauvegardée** (Google Drive, historique de versions, chaîne all-cron). Un coffre séparé imposerait sa propre
  sauvegarde et sa propre restauration, sans gain.
- **Un appel serveur à serveur suffit.** Les apps appellent le Hub déjà signées (§6.1) ; un coffre chez Cloudflare ajouterait un
  saut réseau et une seconde clé à faire tourner, pour un besoin que le Hub couvre.
- **La clé de chiffrement est déjà dans Nomad**, avec les autres secrets du Hub. Pas de nouveau secret à créer ni à perdre.

Ce qui reste au coffre opérateur : les clés racine de Veridian (signature, comptes d'infrastructure, clés de l'opérateur). Elles
ne concernent aucun client et ne doivent pas dépendre du Hub : un Hub en panne ne doit pas couper l'accès de Robert à sa propre
infrastructure.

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

## Ce qui n'est PAS migré

Les clés d'IA déjà rangées (table `ia_branchements`) et les jetons des connecteurs (connexions externes, table `fournisseur_connexions` pour les fournisseurs)
restent chiffrés comme avant, avec le contexte `v1` de leur usage. **Aucune migration forcée** : elle casserait les branchements
en cours si elle échouait à moitié, et elle n'apporte rien à la sécurité tant que le contexte par usage reste en place. Une
migration idempotente pourra venir plus tard, tenant par tenant, si Robert le demande.

## Accès

| Qui | Lit | Écrit |
|---|---|---|
| Membre de l'organisation (session Hub) | la liste, sans valeur | rien |
| Propriétaire ou administrateur (session Hub) | la liste | poser, faire tourner, supprimer |
| App signée (§6.1, `POST /api/coffre/app`) | un secret de **son** app, dans un espace vivant | rien |
| Serveur (lecture explicite, `lireClair`) | le secret d'un tenant donné | rien |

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

## Ce que la session Hub doit mesurer avant de dire « prouvé »

- La latence d'un appel signé `POST /api/coffre/app` depuis une app (médiane et p95), et son coût sur le pool Postgres.
- La panne : Hub arrêté ou base injoignable → l'app doit tomber en repli propre, sans fuite ni valeur de remplacement.
- La restauration : un secret restauré depuis la sauvegarde se déchiffre avec la même `VAULT_ENC_KEY`.
- Un parcours réel : poser un secret dans l'écran, le lire depuis une app signée, le tourner, vérifier que l'ancienne valeur n'est plus
  servie, puis supprimer. Chaque étape vérifiée dans le navigateur et dans l'audit.

## Ce qui reste hors du coffre Hub

- Les clés racine de Veridian (coffre opérateur, signature biométrique, décision du 06/12).
- Les secrets d'infrastructure (Nomad, Tailscale, SSH) : ils restent dans `~/credentials`, hors dépôt.
- Les valeurs des clients qui sont déjà dans une app (CRM, Notifuse) tant qu'elles n'ont pas été rebranchées par l'écran.
