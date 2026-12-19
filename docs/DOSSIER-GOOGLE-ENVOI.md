# Dossier de vérification Google : envoi Gmail seul (VER-296)

Robert, 19/12 : « si c'est gratuit d'avoir les scopes d'envoi de mail faut y aller », « il faut pas se faire refuser ». On dépose
l'ENVOI seul (`gmail.send`, sensible, sans CASA), sur un projet Google NEUF qui ne déclare que `openid`, `email`, `profile`,
`gmail.send`. La lecture (`gmail.readonly`, restreinte) reste sur `veridian-preprod` et passera plus tard, avec CASA (VER-289).
Grille de contrôle : `~/.claude/skills/oauth/reference/verification/README.md`.

## Ce qui se saisit dans la console (projet neuf)

| Champ | Valeur |
|---|---|
| Nom de l'application | Veridian |
| Logo | `docs/logo-veridian-120.png` (120 × 120, réduit de `public/logo-veridian.png` de la vitrine, le même que sur veridian.site) |
| E-mail d'assistance | r.brunon@veridian.site |
| Page d'accueil | https://veridian.site (ne redirige pas ; section `#plateforme` qui décrit le produit et l'envoi Gmail) |
| Politique de confidentialité | https://veridian.site/confidentialite (UNE seule politique ; `app.veridian.site/privacy` y renvoie en 308) |
| Conditions d'utilisation | https://app.veridian.site/terms |
| Domaine autorisé | veridian.site (vérifié dans la Search Console par un propriétaire du projet) |
| Type d'utilisateur, statut | Externe, « En production » (un projet en test ne se vérifie pas) |
| Scopes | `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`, `https://www.googleapis.com/auth/gmail.send` |
| Client OAuth | Application Web ; URI de redirection `https://app.veridian.site/api/gmail/connect/callback` et `https://hub.staging.veridian.site/api/gmail/connect/callback` |

Branchement au Hub, sans code : l'identifiant et le secret du client vont dans `GOOGLE_MAIL_CLIENT_ID` et `GOOGLE_MAIL_CLIENT_SECRET` de
`nomad/jobs/hub` (par stdin, `nomad-v var hub fusionner`), puis `scripts/redemarrer-roulant.sh`. Le Mail Gateway ne demande que ces
quatre scopes (`lib/mail/gmail-oauth.ts`, `GMAIL_SEND_SCOPES`).

## Justification du scope (à coller, en anglais)

> Veridian (https://veridian.site) is a sales and customer-relationship platform for small businesses: a CRM, email follow-ups, quotes
> and replies to their own customers, used at https://app.veridian.site. We request `gmail.send` so that the messages a user writes or
> approves inside Veridian (a follow-up, a quote, a reply to one of their contacts) are sent from the user's own Gmail address and appear
> in their Sent folder, instead of coming from an unknown address their customers do not recognize. Veridian only calls
> `users.messages.send` when the user sends a message from Veridian. It never reads, modifies or deletes anything in the mailbox.
> `gmail.send` is the narrowest Gmail scope that allows sending: `gmail.compose` and `gmail.modify` would also grant access to drafts or
> to the mailbox, which we do not need. We keep only a send log (recipient, subject, date, Gmail message id) for the user's history and
> for security, never the message body. OAuth tokens are encrypted at rest (AES-256-GCM, key stored outside the database), never logged,
> and are revoked at Google when the user disconnects Gmail or deletes their account. Google user data is never sold, never used for
> advertising, analytics audiences or AI model training, and Veridian complies with the Google API Services User Data Policy, including
> the Limited Use requirements (https://veridian.site/confidentialite#limited-use).

## Vidéo de démonstration (scénario, une seule prise, navigateur en anglais)

1. https://veridian.site : section « La plateforme Veridian » et lien vers la politique (le nom et le logo de l'écran de consentement).
2. Connexion à https://app.veridian.site, puis **Settings, Mail** (`/dashboard/settings/mail`), bouton « Connecter Gmail ».
3. Écran de consentement Google, **en anglais** : la barre d'adresse montre `client_id=…` (le client du projet déposé) ; on montre la
   liste des autorisations (seulement l'identité et « Send email on your behalf »), puis **Allow**.
4. Retour au Hub : « Gmail connecté ». Bouton « Tester l'envoi » vers r.brunon@veridian.site.
5. La boîte de r.brunon@veridian.site : le mail reçu, expéditeur = l'adresse Gmail reliée ; le dossier « Envoyés » de cette adresse.
6. Révocation : bouton « Déconnecter », puis https://myaccount.google.com/permissions où Veridian n'apparaît plus.

Hébergement : YouTube non répertoriée (ou Drive partagé « toute personne disposant du lien »).

## Ce qui attend une personne

- **Robert ou la parente** : créer le projet neuf, son écran de consentement et son client (console Google) ; déposer l'identifiant et le
  secret dans le coffre.
- **Robert** : la vidéo demande une vraie connexion Google et le clic « Allow » sur son compte ; aucun agent ne saisit son mot de passe ni
  ne consent à sa place. Un compte Hub doit exister à l'adresse Google reliée (le Hub refuse un Gmail d'une autre adresse) : aujourd'hui
  il n'y en a pas pour r.brunon@veridian.site.
- **Relecteur Google** : son adresse reçoit l'accès (compte de test sans double authentification, ou invitation) avant le dépôt.
