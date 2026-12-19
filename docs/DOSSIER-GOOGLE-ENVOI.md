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

### La prise de Robert : étapes jouées par la parente (Robert, 19/12 : « je veux juste avoir à filmer la connexion OAuth »)

La parente pilote le Chrome de Robert sur rbt (Claude in Chrome, ses sessions déjà ouvertes) ; l'enregistreur d'écran de rbt tourne de
l'étape 0 à l'étape 12 sans coupure, le montage découpe. **Robert ne fait qu'une chose : le clic « Allow » (étape 5).** Aucun agent ne
saisit un mot de passe ni ne consent. Les durées sont le temps à l'écran à tenir (pause immobile), pas un plafond.

| # | Action (parente) | URL ou élément | À l'écran, tenir |
|---|---|---|---|
| 0 | Fenêtre Chrome plein écran 1920 × 1080, onglets privés fermés, zoom 100 %, enregistreur lancé | | 3 s |
| 1 | Ouvrir le CRM, espace Veridian de Robert | https://crm.app.veridian.site | 5 s |
| 2 | Ouvrir le contact de test (Personnes → « Test Recipient ») | fiche du contact | 5 s |
| 3 | « Nouveau message » → menu → **« Relier une boîte Gmail »** : la fenêtre surgissante 520 × 720 s'ouvre sur le Hub, qui renvoie vers Google | `…/api/gmail/connect?return=…` puis `accounts.google.com` | 3 s |
| 4 | Google « Choose an account » : choisir **r.brunon@veridian.site** (la parente clique la ligne ; aucun mot de passe si la session Google est ouverte, sinon Robert le tape lui-même) | | 4 s |
| 5 | Écran de consentement **en anglais** (`hl=en` posé par le Hub) : survoler la ligne « Send email on your behalf », montrer la barre d'adresse de la fenêtre (`client_id=493229977035-…`, `scope=…gmail.send`), puis **Robert clique « Allow »** | | 10 s avant le clic |
| 6 | La fenêtre se ferme seule ; message « Boîte Gmail reliée » dans le CRM | | 4 s |
| 7 | Écrire au contact de test : « Envoyer depuis » = r.brunon@veridian.site, objet « Veridian test message », corps d'une ligne ; **Envoyer** | compositeur du CRM | 8 s |
| 8 | Ouvrir la boîte du destinataire de test, afficher le message reçu et son expéditeur | webmail du destinataire | 6 s |
| 9 | Ouvrir Gmail de r.brunon@veridian.site, dossier **Sent** : le message y est | https://mail.google.com/mail/u/?authuser=r.brunon@veridian.site#sent | 5 s |
| 10 | Déconnecter la boîte : bouton **Déconnecter** (confirmer la boîte de dialogue) | https://app.veridian.site/dashboard/settings/mail | 5 s |
| 11 | Montrer que Veridian n'a plus d'accès chez Google | https://myaccount.google.com/permissions?authuser=r.brunon@veridian.site | 6 s |
| 12 | Arrêter l'enregistreur, rendre le fichier brut à la session Hub (chemin sur rbt) | | |

Conditions avant de tourner :
- le CRM sert le bouton « Relier une boîte Gmail » en prod, éprouvé jusqu'à l'écran Google par la session Hub (« prêt pour la prise ») ;
- aucune boîte r.brunon@veridian.site déjà reliée (sinon l'écran saute) : `GET /api/mail/gmail/comptes` vide ;
- un contact « Test Recipient » dans le CRM dont l'adresse est une boîte de test ouverte dans un onglet (ni la boîte perso de Robert ni
  un client) ;
- au montage, l'écran « Choose an account » est flouté sauf la ligne choisie (les autres comptes de Robert n'apparaissent pas en clair).

Hébergement (Robert, 19/12) : Google Drive Veridian, dossier « Verification Google », partage « toute personne disposant du lien ».

Recette déjà faite (19/12, staging) : `scripts/recette-consentement-gmail.mjs` mène du Hub à l'écran Google ; projet lu dans l'URL
493229977035, scopes exactement `openid email profile gmail.send`.

## Ce qui attend une personne

- **Robert ou la parente** : créer le projet neuf, son écran de consentement et son client (console Google) ; déposer l'identifiant et le
  secret dans le coffre.
- **Robert** : le seul clic « Allow » de la prise (étape 5) ; aucun agent ne saisit son mot de passe ni ne consent à sa place. Le Hub
  n'exige plus que la boîte Gmail ait la même adresse que le compte Veridian (19/12) : la boîte reliée appartient au compte connecté.
- **Relecteur Google** : son adresse reçoit l'accès (compte de test sans double authentification, ou invitation) avant le dépôt.
