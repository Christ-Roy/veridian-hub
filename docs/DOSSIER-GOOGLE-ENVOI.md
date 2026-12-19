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

## Justification du scope (texte à coller chez Google, donc en anglais)

Robert, 19/12 : on présente le CRM (correspondance commerciale, le cas que Google accepte), et l'on traitera le passage à l'échelle le
jour venu. Veridian est un outil d'envoi neutre, comme Lemlist : les CGU (`/terms#envoi-emails`) engagent l'utilisateur à n'écrire qu'à
des destinataires consentants (RGPD), sans liste achetée, avec désinscription, et nous permettent de suspendre un profil en cas d'abus.

> Veridian (https://veridian.site) is a CRM and sales platform for small businesses, used at https://app.veridian.site. In the Veridian
> CRM, a user writes emails to their own contacts and customers (a reply, a follow-up, a quote) and can schedule follow-ups in Veridian
> Mail. With a "Connect Gmail" button, these messages are sent from the user's own Gmail address and appear in their Sent folder, so
> their customers recognize the sender. We request `gmail.send` only to call `users.messages.send` for messages the user has written or
> approved in Veridian: nothing is sent without the user's action. It is the narrowest Gmail scope that allows sending: `gmail.compose`
> and `gmail.modify` would also grant access to drafts or to the mailbox, which we do not use; the mailbox is never read. Each message
> has exactly one recipient, the sender is always the connected account, and sending stays under Gmail's daily limits (450 messages per
> 24 hours for a consumer account, 1,800 for Google Workspace). We keep only a send log (recipient, subject, date, Gmail message id),
> never the message body. OAuth tokens are encrypted at rest (AES-256-GCM, key outside the database), never logged, never sent to the
> browser or to another service, and are revoked at Google when the user disconnects Gmail or deletes their account. Google user data is
> never sold, never used for advertising, analytics audiences or AI model training, and Veridian complies with the Google API Services
> User Data Policy, including the Limited Use requirements (https://veridian.site/confidentialite#limited-use). Veridian is a neutral
> sending tool: our Terms of Service (https://app.veridian.site/terms#envoi-emails) require users to email only recipients who agreed to
> receive their messages (GDPR), forbid purchased or rented lists, require a one-click unsubscribe in every campaign, and let us suspend
> any sending profile on complaints or abnormal spam reports.

## Vidéo de démonstration : scénario minute par minute (navigateur en anglais, 1920 × 1080)

Robert, 19/12 : les agents font la vidéo ; Robert ne filme que ce qui exige ses mots de passe (sa session Veridian, le consentement
Google, sa boîte Gmail). Prise de Robert sur rbt (enregistreur « VeridianCapture » de la parente, MKV), le reste en navigateur automatisé,
montage ffmpeg par la session Hub sous `lourd`, sous-titres anglais incrustés qui nomment la portée au moment où elle sert.

| Temps | Source | Ce qu'on voit | Sous-titre anglais |
|---|---|---|---|
| 0:00 à 0:10 | carton (Hub) | Titre, nom « Veridian », projet 493229977035, portée demandée | « Veridian: Gmail send-only integration. Requested scope: gmail.send » |
| 0:10 à 0:30 | automatisé (Hub) | https://veridian.site, défilement jusqu'à « La plateforme Veridian » | « Public homepage: what Veridian does and why it asks for Gmail » |
| 0:30 à 0:45 | automatisé (Hub) | https://veridian.site/confidentialite#donnees-google puis #limited-use | « Privacy policy: Google data use and the Limited Use disclosure » |
| 0:45 à 0:55 | automatisé (Hub) | https://app.veridian.site/terms#envoi-emails | « Terms: users may only email contacts who agreed to receive messages » |
| 0:55 à 1:15 | **prise de Robert** | Connexion à Veridian (robert.brunon@veridian.site), ouverture du CRM, d'un contact de test | « The user signs in to the Veridian CRM » |
| 1:15 à 1:25 | **prise de Robert** | Bouton « Connecter Gmail » : fenêtre surgissante | « The user chooses to send from their own Gmail » |
| 1:25 à 2:05 | **prise de Robert** | Choix de la boîte r.brunon@veridian.site ; écran de consentement EN ANGLAIS ; on montre la barre d'adresse (`client_id=493229977035-…`) et la ligne « Send email on your behalf » ; **Allow** | « OAuth consent: client 493229977035. Scope gmail.send: send email on the user's behalf. The mailbox is never read » |
| 2:05 à 2:15 | **prise de Robert** | Retour au CRM : « Gmail relié : r.brunon@veridian.site » | « The connected mailbox is shown before any sending » |
| 2:15 à 2:45 | **prise de Robert** | Message écrit à un contact de test, envoyé | « gmail.send is used here: users.messages.send, one recipient, sent by the user » |
| 2:45 à 3:10 | **prise de Robert** | La boîte du contact de test : le message reçu ; puis « Sent » de r.brunon@veridian.site | « The message arrives from the user's own address and appears in their Sent folder » |
| 3:10 à 3:30 | **prise de Robert** | Déconnexion de la boîte dans le CRM, puis https://myaccount.google.com/permissions : Veridian n'y est plus | « Disconnecting revokes access at Google; tokens are deleted » |
| 3:30 à 3:40 | carton (Hub) | Rappel : aucune lecture, jetons chiffrés, Limited Use | « No mailbox reading. Tokens encrypted at rest. Google API Services User Data Policy, Limited Use » |

La prise de Robert est UNE seule séquence (0:55 à 3:30), découpée au montage ; il suit le tableau, sans parler. Condition : le bouton
« Connecter Gmail » du CRM servi en prod sur le client 493… (session CRM).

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
