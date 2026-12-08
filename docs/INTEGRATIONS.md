# Intégrations : le Hub, courtier de jetons des fournisseurs

Un espace relie son compte Microsoft 365, Google Workspace ou Infomaniak une fois ; le Hub garde le refresh token chiffré
(`fournisseur_connexions`, `VAULT_ENC_KEY`) et rend aux apps (CRM, Mail) un jeton d'accès frais, par usage, sur appel signé.

## Code

- `lib/fournisseurs/registre.ts` : un fournisseur = une entrée (points OAuth, émetteurs de l'id_token, portées par usage, variables du client).
  Ajouter un fournisseur ne touche rien d'autre. Usages en attente (`enAttente`) : affichés, jamais demandés.
- `lib/fournisseurs/connexion.ts` : consentement PKCE scellé, échange du code, identité (id_token vérifié par émetteur et audience, sinon
  userinfo), consentement incrémental, portées vraiment accordées (Google : `scopesRendus`), renouvellement (refresh qui tourne).
  Sans refresh token (Infomaniak sans offline), la connexion vit ce que vit le jeton puis passe « à rebrancher ».
- `lib/fournisseurs/essais.ts` : essais réels (dernier mail, mail TEST à soi, agenda, fichiers, profil, Search Console), hôtes d'API figés,
  journal `integration.essai` (route, code, durée, erreur ; jamais de jeton ni de contenu).
- Routes signées des apps : `POST /api/fournisseurs/<f>/consentement`, `POST /api/fournisseurs/<f>/jeton` ; retour : `GET /api/fournisseurs/<f>/retour`.

## Page d'administration (provisoire, 08/12)

`/dashboard/admin/integrations` (route `POST /api/admin/integrations`, session d'administrateur seule, même origine, espaces dont
l'administrateur est propriétaire) : connecter, état, essais, journal. **Cible** : le CRM et Notifuse montrent eux-mêmes « Connecter »
par la route signée `consentement` ; le Hub reste la fenêtre OAuth seule. Rien ici ne doit l'empêcher.

## Fournisseurs

| Fournisseur | Client | Retour à déclarer chez lui | Usages |
|---|---|---|---|
| Microsoft 365 | `INTEG_MICROSOFT_*` | `https://app.veridian.site/api/fournisseurs/microsoft/retour` | mail, agenda, contacts, fichiers |
| Google Workspace | `INTEG_GOOGLE_*` (projet 792581780186, partagé avec les connecteurs) | `https://app.veridian.site/api/fournisseurs/google/retour` | mail (portée restreinte : comptes de test ou audience interne), agenda, contacts, fichiers, Search Console |
| Infomaniak | `INTEG_INFOMANIAK_*` (client « Veridian Hub » 14886, coffre `INFOMANIAK_OAUTH_*`) | `https://app.veridian.site/api/fournisseurs/infomaniak/retour` | profil ; mail, agenda, contacts, kDrive attendent Infomaniak (ticket INK-MAS-41199-166) |

Les clés se posent dans `nomad/jobs/hub` par `nomad-v var hub fusionner nomad/jobs/hub` (JSON sur l'entrée standard, rien d'affiché),
avant le déploiement qui les rend (`deploy/hub.nomad.hcl`, lignes en `with`).
