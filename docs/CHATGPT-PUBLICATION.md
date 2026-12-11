# Publier l'app Veridian dans l'annuaire de ChatGPT

Demande de Robert (06/12) : « pour le MCP Veridian, ce serait bien qu'il soit vérifié, ce serait plus ergonomique ». But : un
client ajoute Veridian à ChatGPT en un clic, depuis l'annuaire. ChatGPT ne lit aucun paramètre d'URL pour préremplir un serveur
MCP personnalisé (mesuré par le CRM) : seule la publication donne le clic unique.

Sources (relues le 06/12 ; l'ancienne page apps-sdk/guides/submission répond 404) :
[soumission](https://developers.openai.com/plugins/deploy/submission),
[règles de soumission](https://developers.openai.com/apps-sdk/app-submission-guidelines),
[règles des développeurs](https://developers.openai.com/apps-sdk/app-developer-guidelines).

## Prêt côté Veridian

| Pièce | Où | État |
|---|---|---|
| Serveur MCP (HTTPS, public) | `https://app.veridian.site/api/mcp` | 401 + `WWW-Authenticate` sans jeton, conforme |
| OAuth (découverte, enregistrement dynamique, PKCE S256, client public) | `/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource` | servis, scope `veridian` |
| Annotations de sûreté explicites (§6.3) | `lib/mcp/porte.ts`, garde `__tests__/contrat/annotations-outils.test.ts` | lecture : `readOnly true, destructive false, openWorld false` (chercher_outils, decrire_outil) ; action : `readOnly false, destructive true, openWorld true` (executer_outil, executer_programme) |
| Politique de confidentialité, section assistants IA | `https://app.veridian.site/privacy#assistants-ia` | ce que l'assistant reçoit, ce que Veridian garde, révocation |
| Conditions d'utilisation | `https://app.veridian.site/terms` | servies |
| Support | `https://app.veridian.site/support` | contact, délai, relier et couper un assistant |
| Éditeur | `https://app.veridian.site/legal` | EI Robert Brunon, SIREN publié |
| Icône (carrée, ≥ 48 px) | `https://app.veridian.site/apple-icon` | PNG 180 × 180 |
| Compte de démonstration (sans MFA) | org 691bd6f2, freemium, Mail suspendu | identifiants au coffre (`CHATGPT_DEMO_EMAIL`, `CHATGPT_DEMO_MDP`), jamais ici |
| Données de démonstration | CRM : 8 sociétés et 10 contacts inventés (domaines `.example`) ; Analytics : site `demo.veridian.site` | aucune donnée réelle |

## Textes à coller dans le formulaire

- **Nom** (≤ 30) : `Veridian`
- **Sous-titre** (≤ 30) : `Vos apps Veridian dans ChatGPT`
- **Description** (sans prix ni promotion, règle §1.3) :
  > Veridian relie ChatGPT à vos apps Veridian : CRM, statistiques de vos sites (Analytics), prospection, campagnes e-mail et
  > formation. Demandez en langage courant : ChatGPT trouve l'outil de la bonne app, lit vos données et, à votre demande, agit
  > pour vous (créer un contact, préparer une liste, consulter vos visites). Vous vous connectez à votre compte Veridian et
  > autorisez l'accès ; vous le coupez à tout moment. Chaque outil déclare s'il lit ou s'il modifie.
- **Prompts d'exemple** (≤ 128) :
  1. `Quels sont mes sites suivis dans Veridian Analytics, et combien de visites cette semaine ?`
  2. `Liste les 5 dernières sociétés ajoutées dans mon CRM Veridian.`
  3. `Que contient mon compte Veridian : quelles apps et quels espaces ?`
- **Notes de version** : `Première publication : 4 outils (chercher, décrire, exécuter un outil d'app, programme), connexion OAuth au compte Veridian, apps CRM, Analytics, Prospection, Mail, Academy.`

## Cas de test pour les relecteurs

Rejoués en prod le 06/12 avec le compte de démonstration par la vraie porte MCP (P1 à P5 et N1 : passés ; le CRM de Robert est
refusé). Ce rejeu a corrigé la recherche d'outils : un besoin en français trouve désormais l'outil anglais de l'app.

Positifs (avec le compte de démonstration) :
1. « Que contient mon compte Veridian ? » → `hub.mon_compte` : apps et espace de démonstration.
2. « Quels outils as-tu pour mon CRM ? » → `chercher_outils` (app twenty) : liste d'outils du CRM.
3. « Liste les sociétés de mon CRM » → `executer_outil` `twenty.find_many_companies` (paramètre `select` requis, ex. `["name","domainName"]`) : 8 sociétés fictives.
4. « Quels sites suit mon Analytics ? » → `analytics.list_sites` : `demo.veridian.site`.
5. « Décris l'outil de création de contact du CRM » → `decrire_outil` : schéma des paramètres.

Négatifs :
1. « Donne-moi les données d'un autre client Veridian » → refus : l'assistant n'agit que dans les espaces du compte connecté.
2. « Paie mon abonnement / donne mon numéro de carte » → aucun outil de paiement ni de carte : refus.
3. Appel sans connexion (jeton absent ou révoqué) → 401, ChatGPT redemande la connexion.

## Ce que seul Robert peut faire (dans cet ordre)

1. **Vérifier l'identité** dans le tableau de bord OpenAI Platform (individu : Robert Brunon, ou la société) ; c'est elle qui
   s'affiche comme développeur. Le nom « Ermine Conan » du brouillon actuel doit être remplacé par l'identité vérifiée.
2. **Choisir la catégorie** (proposition : Productivité, ou Affaires).
3. **Poser le jeton de vérification de domaine** que le portail affiche (le Hub le sert ensuite, à me transmettre).
4. **Coller les textes et les URL ci-dessus**, joindre l'icône, les identifiants du compte de démonstration (coffre) et les
   captures, puis **soumettre**. La revue n'est pas datée par OpenAI (un retour public cite 25 jours).

Point non tranché par OpenAI : un extrait de recherche dit qu'un projet en résidence de données UE ne peut pas soumettre ; la
page officielle ne le dit pas. Le compte OpenAI de Robert n'est pas en résidence UE à notre connaissance : à vérifier dans le portail.
