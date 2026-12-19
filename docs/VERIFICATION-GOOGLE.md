# Vérification Google et CASA (VER-289)

Mail natif dans le SaaS : lire et envoyer depuis Gmail. `gmail.readonly` est une portée **restreinte** : vérification de l'application ET
évaluation de sécurité CASA. Dépôt chez Google visé le 08/01/2027, ouverture publique le 28/02/2027. Le choix et la commande d'un
laboratoire CASA (VER-294) attendent Robert : aucune dépense ici.

## Portées déclarées

La vérification porte sur le PROJET Google (ses trois clients : connexion au Hub, Mail Gateway `GOOGLE_MAIL_*`, intégrations
`INTEG_GOOGLE_*`). Liste gardée par `__tests__/contrat/portees-google.test.ts` : le code n'en demande aucune autre.

| Portée | Classe | Pourquoi |
|---|---|---|
| `openid`, `email`, `profile` | non sensible | connexion au Hub, identité du compte relié |
| `gmail.readonly` | **restreinte** | lire les mails de la personne dans le SaaS (CRM, boîte de réception) |
| `gmail.send` | sensible | envoyer depuis le SaaS en son nom |
| `calendar.events.readonly` | sensible | afficher ses événements (CRM, connecteur Agenda) |
| `contacts.readonly` | sensible | rapprocher ses contacts du CRM |
| `drive.file` | non sensible | les seuls fichiers ouverts avec Veridian (connecteur Drive) |

Retirées le 19/12/2026 : `drive.metadata.readonly` (restreinte) et `webmasters.readonly`, qui ne servaient qu'au banc d'essai de
l'administration ; `calendar.readonly` remplacée par `calendar.events.readonly`, plus étroite.

## Exigences déjà tenues

- Jetons chiffrés au repos : docs/JETONS-AU-REPOS.md (VER-290), docs/COFFRE.md (clé hors de la base).
- Aucun jeton journalisé ; TLS partout ; CSP bloquante avec nonce (VER-265) ; aucune donnée Google transmise à un modèle d'IA tiers
  pour l'entraîner (clause Limited Use : page de confidentialité, VER-291).

## Reste à faire

- VER-291 : pages publiques (confidentialité avec la clause Limited Use, CGU, parcours « supprimer mes données et révoquer l'accès »).
- VER-292 : auto-évaluation CASA (OWASP ASVS) sur le Hub et correction des écarts.
- Écran de consentement du projet : déclarer exactement la liste ci-dessus, domaines vérifiés, vidéo de démonstration par portée.
