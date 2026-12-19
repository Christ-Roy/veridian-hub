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

> Veridian (https://veridian.site) is a sales and email-marketing platform for small businesses, used at https://app.veridian.site.
> Its email tool, Veridian Mail, lets a user write campaigns and follow-up sequences to their own contacts. With a "Connect Gmail"
> button, the user creates a sending profile so that these messages are sent from their own Gmail address and appear in their Sent
> folder, instead of coming from an unknown address their contacts do not recognize. We request `gmail.send` only to call
> `users.messages.send` for messages the user has written and launched in Veridian: nothing is sent without the user's action. It is
> the narrowest Gmail scope that allows sending: `gmail.compose` and `gmail.modify` would also grant access to drafts or to the
> mailbox, which we do not use; the mailbox is never read. Each message has exactly one recipient, the sender is always the connected
> account, and sending stays under Gmail's daily limits (we stop at 450 messages per 24 hours for a consumer account and 1,800 for
> Google Workspace), so a large campaign is spread over several days. We keep only a send log (recipient, subject, date, Gmail message
> id), never the message body. OAuth tokens are encrypted at rest (AES-256-GCM, key outside the database), never logged, never sent to
> the browser or to another service, and are revoked at Google when the user disconnects Gmail or deletes their account. Google user
> data is never sold, never used for advertising, analytics audiences or AI model training, and Veridian complies with the Google API
> Services User Data Policy, including the Limited Use requirements (https://veridian.site/confidentialite#limited-use).

## Vidéo de démonstration (scénario, une seule prise, navigateur en anglais)

Elle ne se tourne qu'une fois le bouton « Connecter Gmail » de Notifuse servi : elle doit montrer l'usage réel.

1. https://veridian.site : section « La plateforme Veridian », lien vers la politique.
2. Connexion à Veridian Mail (`notifuse.app.veridian.site`), **Profils d'envoi**, bouton « Connecter Gmail ».
3. Fenêtre de consentement Google, **en anglais** : la barre d'adresse montre `client_id=493229977035-…` ; on montre la liste des
   autorisations (l'identité et « Send email on your behalf »), puis **Allow**. La fenêtre se ferme, le profil « Gmail » apparaît.
4. Une campagne vers un contact de test (r.brunon@veridian.site) écrite et lancée dans Veridian Mail avec ce profil.
5. La boîte de r.brunon@veridian.site : le message reçu, expéditeur = l'adresse Gmail reliée ; le dossier « Envoyés » de cette adresse.
6. Révocation : déconnexion du profil, puis https://myaccount.google.com/permissions où Veridian n'apparaît plus.

Hébergement : YouTube non répertoriée (ou Drive partagé « toute personne disposant du lien »).

Recette déjà faite (19/12, staging) : `scripts/recette-consentement-gmail.mjs` mène du Hub à l'écran Google ; projet lu dans l'URL
493229977035, scopes exactement `openid email profile gmail.send`.

## Ce qui attend une personne

- **Robert ou la parente** : créer le projet neuf, son écran de consentement et son client (console Google) ; déposer l'identifiant et le
  secret dans le coffre.
- **Robert** : la vidéo demande une vraie connexion Google et le clic « Allow » sur son compte ; aucun agent ne saisit son mot de passe ni
  ne consent à sa place. Un compte Hub doit exister à l'adresse Google reliée (le Hub refuse un Gmail d'une autre adresse) : aujourd'hui
  il existe pour r.brunon@veridian.site depuis le 19/12 (`provisionne_max`, invitation envoyée dans sa boîte).
- **Relecteur Google** : son adresse reçoit l'accès (compte de test sans double authentification, ou invitation) avant le dépôt.
