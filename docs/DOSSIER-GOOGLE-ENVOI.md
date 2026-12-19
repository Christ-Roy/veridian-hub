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

## Vidéo de démonstration (scénario, une seule prise, navigateur en anglais)

Elle ne se tourne qu'une fois le bouton « Connecter Gmail » du CRM servi sur ce client : elle doit montrer l'usage réel.

1. https://veridian.site : section « La plateforme Veridian », lien vers la politique.
2. Robert se connecte au CRM avec son compte Veridian (robert.brunon@veridian.site), ouvre un contact, bouton « Connecter Gmail ».
3. Fenêtre de consentement Google, **en anglais**, sur la boîte r.brunon@veridian.site (utilisatrice de test) : la barre d'adresse
   montre `client_id=493229977035-…` ; on montre les autorisations (l'identité et « Send email on your behalf »), puis **Allow**.
4. Retour au contact : « Gmail relié : r.brunon@veridian.site ». Robert écrit un message à un contact de test et l'envoie.
5. La boîte du contact de test : le message reçu, expéditeur r.brunon@veridian.site ; puis le dossier « Envoyés » de cette boîte.
6. Révocation : déconnexion de la boîte, puis https://myaccount.google.com/permissions où Veridian n'apparaît plus.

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
