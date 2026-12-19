# PRICING-VERIDIAN.md — Source de vérité pricing & trial cross-app

> **Statut** : v1.3 (2026-12-19 : boîtes Gmail d'envoi, 5 en freemium, VER-297, Robert : « faire comme lemlist […] ils limitent à 5 en plan gratuit »), figé par Robert (v1.0 du 2026-05-21 ; plans offerts et freemium ouvert du 29/11)
> **Scope** : pricing + flow trial + responsabilités cross-app pour TOUTES
> les apps Veridian (Notifuse, Prospection, Analytics, CMS, futures).
> **Audience** : agents Claude (Hub + apps), reviewers humains, Robert.
> **Compagnons** :
> - `CONTRAT-HUB.md` — contrat technique d'intégration apps↔Hub
> - `CONTRAT-HUB-API-REF.md` — référence API exhaustive
> - `CLAUDE-ROOT.md` — instructions agents racine
>
> 🔥 **Règle absolue** : ce doc est la source de vérité pricing/trial.
> Si une app implémente quelque chose qui contredit ce doc, l'agent doit
> raise la contradiction avant d'agir (et NON le code après-coup).

---

## Sommaire

1. [Philosophie globale](#philosophie-globale)
2. [Grille de prix](#grille-de-prix)
3. [Flow trial complet](#flow-trial-complet)
4. [Responsabilités cross-app](#responsabilités-cross-app)
5. [Implémentations actuelles](#implémentations-actuelles)
6. [Interdits côté code](#interdits-côté-code)
7. [Maillage docs & tickets](#maillage-docs--tickets)

---

## Philosophie globale

**Générosité maximale, conversion par le temps.**

L'app ne doit **JAMAIS** être défigurée par des limites visibles ou des
murs béton. La conversion Free→Pro se fait par la **deadline 15 jours**
(le temps), pas par l'agacement (les limites de features).

**Why** :
- Une app utilisable séduit un client qui convertit parce qu'il l'aime
- Un mur béton frustre un client qui partira chez la concurrence
- Les seats illimités = growth hacking par invitation virale
- Le branding "Powered by Veridian" optionnel évite que les Free
  envoient des emails honteux à leurs destinataires (qui ne paient pas)

Cette décision a été actée par Robert le 2026-05-21 après un pivot
depuis une grille dimensionnelle initiale (500 contacts Free, 5000 Pro,
etc.) jugée trop agressive.

---

## Grille de prix

> **Mise à jour 2026-05-21 (Robert)** : grille consolidée 3 axes
> (Notifuse / Prospection / Bundles cross-app) + valeur ajoutée
> annuelle (support + onboarding + tutos).

### Notifuse standalone

| Dimension | Free | Pro 29€/mo | Business 99€/mo | Enterprise |
|---|---|---|---|---|
| **Durée d'usage** | **15 jours** visibles puis paywall | illimité | illimité | illimité |
| Emails / mois | illimité (BYO) | illimité | illimité | illimité |
| Contacts en base | illimité | illimité | illimité | illimité |
| Boîtes Gmail reliées pour l'envoi (par organisation) | 5 | illimité | illimité | illimité (et `provisionne_max`) |
| Automation sequences | illimité | illimité | illimité | illimité |
| Historique data | illimité | illimité | illimité | illimité |
| Seats invités | illimité | illimité | illimité | illimité |
| Domaines custom | illimité | illimité | illimité | illimité |
| A/B testing | ✅ | ✅ | ✅ | ✅ |
| **Branding "Powered by Veridian"** | ❌ optionnel | ❌ optionnel | ❌ + **white-label custom** | ❌ |

**Annuel Notifuse** : -17% (Pro 290€/an = 24€/mo, Business 990€/an = 82€/mo).

### Prospection standalone

| Dimension | Freemium | Pro 29€/mo | Business 89€/mo |
|---|---|---|---|
| Welcome leads (one-shot à la souscription) | 100 | 2 000 | 8 000 |
| Seats sur même workspace | illimité* | 5 | 25 |
| Workspaces multiples | ✅ | ✅ | ✅ |
| `search_basic` (zone + secteur) | ✅ | ✅ | ✅ |
| `search_advanced` (INPI fraîcheur, growth, web) | ❌ | ✅ | ✅ |
| `icp_scoring` (scoring ICP personnalisé) | ❌ | ✅ | ✅ |
| `pipeline_advanced` (kanban, statuts custom, followups) | ❌ | ✅ | ✅ |
| `notifuse_sequences` (enrôler dans séquence email) | ❌ | ✅ | ✅ |
| `csv_export` | ❌ | ✅ | ✅ |
| `api_access` (clés API publiques) | ❌ | ❌ | ✅ |
| `verified_emails` (devinés + validés MX) | ❌ | ✅ | ✅ |
| `growth_signals` (recrutements, événements INPI) | ❌ | ❌ | ✅ |

*Freemium "seats illimités" = growth hack — chaque invité devient un freemium **séparé** côté Hub (son propre workspace freemium → multiplie l'acquisition virale). Pour partager UN MÊME workspace : Pro ou Business.

**Annuel Prospection** : -17% (Pro 290€/an, Business 890€/an).

#### Achat de leads à la commande (refill dégressif) — RETIRÉ le 15/11/2026

> Robert, 15/11/2026 : Prospection ne vend plus de crédits de leads, le Hub a retiré le flux (cf `CONTRAT-BILLING.md` §8.4). La grille ci-dessous est historique.

Stripe Checkout one-shot par commande. Leads achetés = permanents
dans le workspace (pas de récupération si downgrade). Cap sécurité :
100 000 leads / commande.

| Plan | 1-99 leads | 100-999 | 1k-9k | 10k-49k | 50k+ |
|---|---|---|---|---|---|
| Freemium | 0,50€ | 0,40€ | 0,30€ | — | — |
| Pro | 0,30€ | 0,25€ | 0,18€ | 0,12€ | — |
| Business | 0,20€ | 0,15€ | 0,10€ | 0,06€ | 0,04€ |

Pourquoi pas Stripe Metered : leads = permanents (pas de cumul fin de
mois). Pourquoi pas Wallet/crédits : sur-engineering tant qu'une seule
action monétisable (commande leads). À reconsidérer v2.

### Commun à tous les plans, par compte

| Dimension | Freemium (et sans plan) | Pro | Business | Enterprise, `provisionne_max`, `internal` |
|---|---|---|---|---|
| **Espace de l'assistant IA** (dossier de l'atelier « Mon IA ») | 200 Mo | 1 Go | 1 Go | 2,5 Go |

Appliqué par l'atelier à chaque tour (code : `lib/ia/`, côté atelier), avec un refus propre au-delà, jamais une coupure muette.
Plafonds alignés sur le job de l'infra, qui borne dur à 5 Go (parente, 29/11).

### Bundles cross-app Veridian

| Bundle | Mensuel | Annuel (par mois) | Composition | Économie vs à la carte |
|---|---|---|---|---|
| **Veridian Pro** | **49€/mo** | 41€/mo (490€/an) | Notifuse Pro + Prospection Pro | -15% (58€ → 49€) |
| **Veridian Business** | **149€/mo** | 124€/mo (1490€/an) | Notifuse Business + Prospection Business | -20% (188€ → 149€) |

Bundle = 1 Stripe Subscription qui débloque les deux apps en même
temps. Le dispatcher webhook Stripe propage `update-plan` à Notifuse
ET Prospection sur le même event.

### Plans offerts (assignés par le Hub, jamais par Stripe)

| Plan | Public | Équivalent |
|---|---|---|
| `provisionne_max` | Compte créé par Robert ou à sa demande (route admin, CLI `hub`) | Enterprise illimité, toutes les apps |
| `lifetime_site_vitrine` | Client qui a pris un site vitrine Veridian | Veridian Pro à vie |
| `lifetime_partner` | Partenaire revendeur | Veridian Business à vie |
| `internal` | Usage interne équipe Veridian, et lui seul | Enterprise illimité |

**Immunes au downgrade Stripe** : aucune subscription Stripe associée,
le dispatcher webhook ne les touche pas. Géré via
`POST /api/admin/grant-unlimited` côté apps.

#### `provisionne_max` (Robert, 29/11/2026, VER-279)

Ses mots : « tout doit etre natif et ouvert completement quand je créer un compte ou que tu m'aide a le faire via le cli si je
demande de provisionner un compte c'est qu'il doit etre en max et les curieux que je ne connais pas doivent avoir tout dans la limite
du freemium ».

- **À qui** : tout compte CRÉÉ par une route admin authentifiée (`POST /api/admin/users/create`, donc `hub users:create`). L'origine
  (`cli` ou `admin`) est notée pour le dire, jamais pour décider. Un compte qui existait déjà n'est pas touché par la création ; il
  passe par la migration (`hub comptes provisionnes --migrer --sauf-stripe`), qui saute tout abonnement Stripe en cours et tout autre
  plan offert. Compte de batterie : freemium, sauf `--max`. Refus explicite : `hub users:create --freemium`.
- **Ce qu'il donne** : Enterprise illimité partout, sans aucun geste après la création. Toutes les apps cochées (CRM, Analytics,
  Academy comprise : plus de `hub app-access --app academy`), Mail et Prospection créés à l'activation de l'invitation, le CRM et
  Academy à la première ouverture, chacun à son plan offert. Mon IA, la porte MCP et les connecteurs : ouverts, comme pour tout compte.
  Espace de l'assistant IA : 2,5 Go.
- **Sur le fil** : une marque du Hub (`metadata.plan_offert = provisionne_max`), jamais une valeur du contrat (enum fermé,
  CONTRAT-BILLING §3.2). Projection : `enterprise` + `grant_manual` chez Mail, Prospection (qui le range en `business`), Analytics et
  le CRM ; `entreprise` + `grant_manual` chez Academy (sa grille).
- **Immunisé** contre Stripe (`utils/stripe/prisma-sync.ts` : ni Mail, ni Prospection, ni Analytics, ni le CRM ne bougent) et contre
  la machine d'essai (`lib/trial/run-tick.ts` : jamais activé, jamais ramené au free, aucun mail d'expiration).
- **Différent d'`internal`** : `internal` reste réservé à l'équipe Veridian. Les rapports (`hub comptes provisionnes`, la marque
  `plan_offert`) distinguent les deux.
- **Règle unique** : `lib/plans/provisionne.ts` ; geste : `lib/plans/provisionner.ts`.

### Freemium : le curieux a tout, borné par ces seuls chiffres (29/11/2026)

Une personne qui s'inscrit seule (formulaire, Google, fédération) a toutes les apps ouvertes, sans porte fermée par défaut : CRM,
Analytics, Academy, Mail, Prospection, Mon IA, porte MCP, connecteurs. Son plan est `free` partout, noté au Hub (source locale
`freemium`, jamais envoyée à une app : un `grant_manual` free serait immunisé chez Analytics). Ce qui la borne, et rien d'autre :

| App | Limite chiffrée du freemium |
|---|---|
| Mail (Notifuse) | durée : essai Pro 15 jours révélé à J+2 après le 5e mail, puis lecture seule (drapeau coupé par défaut) ; volumes illimités |
| Prospection | 100 leads de bienvenue (une fois) ; fonctions Pro et Business absentes (table Prospection) |
| Analytics, CRM, Academy | aucune limite : plan `free` stocké |
| Mon IA | espace de l'assistant IA : 200 Mo |

Une app non cochée, une connexion fermée ou un plan absent pour un curieux est un défaut à corriger, pas un réglage. Seule
exception : le CMS, qui s'éteint, reste réservé (ouvert par `hub app-access --app cms --enabled true`).

### Valeur ajoutée annuel (NEW 2026-05-21)

Pour TOUS les plans payants en annuel (Notifuse Pro/Business,
Prospection Pro/Business, Bundles Veridian Pro/Business), inclus :

- ✅ **Support prioritaire** : réponse < 24h ouvrées (vs best-effort
  en mensuel)
- ✅ **Mise en place accompagnée** : 1 session onboarding visio de
  30-60min avec Robert pour câbler les premières automations / setup
  data leads / domaines custom
- ✅ **Tutos personnalisés** : accès au catalogue tutos avancés +
  recettes prêtes à l'emploi par cas d'usage métier

**Justification business** : le rabais -17% annuel doit être perçu
comme un **upgrade de service**, pas juste une remise commerciale.
Le coût acquisition d'un user payant > coût d'1h d'onboarding humain
sur la durée d'1 an (Pro 290€/an = LTV minimum 290€ pour ~30min
investis = ROI évident).

**Côté code** : le flag annuel doit déclencher :
- Création automatique d'un thread support prioritaire dans le canal
  helpdesk (Lark/Slack/email selon stack support choisi)
- Calendar booking link envoyé dans le mail de bienvenue (Calendly /
  Cal.com — à choisir)
- Tag user `veridian_annual=true` dans la DB Hub (analytics + filtre
  support)

### SEULES différenciations réelles (philosophie)

1. **Durée Free Notifuse 15j** — révélée seulement à J+2 après le 5ème
   mail envoyé. Avant : silence total côté UI.
2. **White-label custom** — Business+ peuvent mettre **leur propre
   footer** ("Sent by ClientName") au lieu de juste retirer "Powered
   by Veridian" en Pro.
3. **Features Prospection par plan** (cf table) — la profondeur métier
   (INPI, ICP scoring, growth signals) reste un vrai différentiateur
   parce que c'est une **valeur ajoutée**, pas une limitation
   artificielle.
4. **Welcome leads Prospection** — quantité offerte one-shot proportionnelle au
   plan (modèle "data permanente, pas quota mensuel").
5. **Annuel = service premium** (support + onboarding + tutos).

**Note BYO sending Notifuse** : Notifuse ne fournit pas de provider
d'envoi. Les clients connectent leur propre Gmail / Outlook / SES /
SMTP. C'est **leur provider qui limite**, pas nous. Mettre un cap
email = paywall artificiel sur un service qu'on n'offre pas. Cf.
memory `project_email_sending_strategy.md`.

---

## Flow trial complet

```
Phase 1 — Signup (J0)
  Tenant créé en free. Mode silence UI total.
  Le client peut TOUT faire (contacts, OAuth, A/B, automation,
  custom domains, seats — illimité partout). Aucun compteur,
  aucun bandeau, aucune deadline visible.

Phase 2 — Mode silence
  Tant que pas 5 mails envoyés : rien ne se passe.
  Le client peut rester ainsi indéfiniment (pas de timeout
  post-signup).

  À terme on relancera par email / leads qualifiés (futur,
  hors scope MVP).

Phase 3 — Activation silencieuse (5e mail envoyé)
  Au 5e mail : timer 2 jours démarre côté serveur.
  Aucune indication visible côté client.

Phase 4 — Révélation trial (J+2 après le 5e mail)
  Bandeau apparaît dans la console :
  "Tu es en essai gratuit Pro — il te reste 15 jours
  pour profiter de tout."

  Le client a déjà investi du temps + a déjà des résultats.
  Effet psychologique = "j'ai investi, je continue".

Phase 5 — Décision pendant les 15j

  Si CB ajoutée n'importe quand
    → CADEAU IMMÉDIAT DE 30 JOURS À PARTIR DU MOMENT OÙ
       CB AJOUTÉE (option A : 30j nets après ajout CB)
    → Le cadeau est INCONDITIONNEL : même si CB retirée
       après, on NE LUI RETIRE PAS les 30j bonus
    → Si CB encore présente à expiration des 30j
       → débit automatique Pro 29€/mois

  Sinon (rien fait pendant 15j)
    → À J+15 : paywall lecture seule
    → Lien "Réactiver" dans le bandeau

  Si upgrade direct sans attendre
    → Débit immédiat, plus de logique trial

Phase 6 — Cancel facile à tout moment
  1 clic dans Settings → confirmation → fini.
  Le client garde son accès jusqu'à fin de période payée
  (convention Stripe standard).

Phase 7 — Subscription Pro normale
  Facturation mensuelle classique. Cancel possible à tout
  moment depuis Settings.
```

**Pourquoi ce design est malin** :

1. **Avant 5 mails** = zéro pression → le sceptique a le temps de juger
2. **Entre 5 mails et J+2** = il investit en silence, prend des habitudes
3. **Bandeau à J+2** = il découvre qu'il a un trial → renversement
   psycho (l'urgence vient de lui, pas de nous)
4. **Cadeau 30j inconditionnel** = retire toute friction "et si
   j'enlève ma carte pour profiter ?" — on s'en fout, c'est gratuit
   pour nous
5. **Auto-débit à expiration** = par défaut il convertit, sauf s'il
   cancel activement

---

## Responsabilités cross-app

### Stripe (source de vérité paiement)
- Webhooks Stripe envoyés vers le **Hub uniquement** (pas vers les apps)
- Convention `metadata.app` sur chaque Subscription pour identifier
  l'app cible (notifuse / prospection / analytics / cms)
- Stripe Customer = 1 humain qui paie potentiellement N apps

### Hub (orchestrateur)
- Reçoit tous les webhooks Stripe (single endpoint)
- Mappe `stripe_customer_id` ↔ `user_id` ↔ tenants par app
- Dispatche `POST <app>/api/tenants/update-plan` aux apps concernées
- **Gère la state machine trial** (5 mails reçu webhook → wait 2j →
  activer trial → wait 15j ou +30j si CB → débit ou expiration)
- Dashboard MRR cross-app
- Notifications (email/Telegram à Robert) sur événements business

### Apps (Notifuse, Prospection, etc.)
- Endpoint `POST /api/tenants/update-plan` (câblé Notifuse, Prospection,
  Analytics ; CRM en cours ; CMS absent, mesuré le 08/11)
- **Émettent les signaux d'engagement métier app-specific** :
  - Notifuse : webhook `tenant.activity_threshold_reached` au 5ème mail
  - Prospection : à définir (5 leads scrapés ?)
  - Analytics : à définir
  - CMS : peut-être pas applicable (pas un signal d'engagement clair)
- Consomment leur propre `/api/limits` pour gater paywall + UI
- **Ne traitent JAMAIS Stripe directement** — toute logique paiement
  passe par le Hub

### Frontière nette

| Qui | Quoi | Pas-quoi |
|---|---|---|
| Stripe | Paiement | N/A |
| Hub | Orchestration + trial state machine + Stripe | Détection d'activité métier |
| Apps | Signaux d'engagement + paywall local | Logique Stripe / state machine trial |

---

## Implémentations actuelles

### Notifuse — pivot pricing livré 2026-05-21

**Code** :
- Migration V37 : 9 colonnes `veridian_plan` (max_contacts, max_seats,
  feature_ab_testing, etc.) — **persistées** mais ne servent plus à
  bloquer
- `DefaultPlanLimits` : tout à `-1` / `true` partout, sauf
  `FeatureWhiteLabel` qui reste Business+
- `featureGatedPaths` : vide (revert lot 4a A/B testing gate)
- 47 unit tests verts + spec `@canary` qui sonde 3 tenants long-lived

**Détail dans** :
- `notifuse-veridian/CLAUDE.md` §"Vision pricing — actée 2026-05-21"
- `notifuse-veridian/todo/2026-05-20-pricing-plans-implementation.md`
- `notifuse-veridian/internal/domain/veridian.go` (`DefaultPlanLimits`)

**Endpoints exposés** :
- `GET /api/tenants/{id}/limits` — expose limites + features (HMAC Hub)
- `POST /api/tenants/provision` — provision (HMAC Hub)
- `POST /api/tenants/update-plan` — change plan (HMAC Hub)
- `POST /api/veridian/admin/grant-unlimited` — échappatoire admin

### Matrice mesurée — 08/11/2026

Chaque ligne est mesurée en prod à la date dite, avec son commit. Ce qui manque se relit en une commande :
`hub reconcile --ecarts` (chaque écart avec sa marche à suivre, puis la liste « non câblé », mesurée à
chaque run). Mettre cette matrice à jour à chaque brique livrée, et retirer toute ligne qui n'est plus vraie.

| Brique | État mesuré le 08/11 | Commit |
|---|---|---|
| Webhook Stripe central (`/api/webhooks`, `lib/stripe/dispatcher.ts`) | ✅ en service : 35 événements reçus, 34 traités, 1 en erreur, dernier le 29/05/2026 ; 0 abonnement actif (2 annulés) | `b53c078` |
| Plan Hub → Notifuse (`update-plan`) | ✅ poussé par l'admin, Stripe et l'essai ; payload v1 (`tenant_id`, `plan`) + statut d'essai, que Notifuse ignore | `aa9ed89` |
| Plan Hub → Prospection (`update-plan` v2) | ✅ poussé par l'admin et Stripe (`lib/prospection/plan-push.ts`) + statut d'essai, que Prospection ignore | `f7843b7` |
| Plan Hub → Analytics (Rybbit) | ✅ endpoint en prod (Rybbit `7c61239`), plan stocké sans limite dans `veridian_hub_plan`, rendu à la découverte ; poussé par `hub plan --app analytics`, `app-access`, Stripe (palier du bundle), essai ; batterie `05-plan` verte, sabotage vu échouer | Hub `aa9ed89` |
| Plan Hub → CRM (Twenty) | ✅ endpoint en prod (Twenty `3008f78`), plan stocké sans limite, rendu à la découverte ; poussé par `hub plan --app crm`, première ouverture, Stripe, essai ; batterie `05-plan` verte, sabotage vu échouer | Hub `aa9ed89` |
| Plan Hub → CMS | ❌ aucun `update-plan` dans le code du CMS (la ligne « déjà câblé CMS » était fausse) | — |
| Statut d'essai transmis avec le plan (`trial_status` : none, trial_active, expired, paid) | ✅ envoyé à toutes les apps ; stocké et rendu par Analytics (Rybbit `72af5cc`) et le CRM (Twenty `ba4577a`) ; Notifuse, Prospection : reçu, non stocké | Hub `5786a72` |
| Lecture seule à l'expiration de l'essai | ❌ appliquée par aucune app, drapeau coupé par défaut : décision de Robert | — |
| Machine d'états de l'essai (`lib/trial/run-tick.ts`, cron 30 min) | ⚠️ code livré, cron vert, mais **jamais déclenchée** : `tenant_trials` vide, aucun signal `tenant.activity_threshold_reached` reçu de Notifuse (0 webhook Notifuse au Hub). Donc aucun essai n'a jamais démarré, aucun plan n'a basculé | `d736da7` |
| Découverte (`GET /api/users/by-email`) | ✅ Notifuse, Prospection, Analytics (jointure `hub_user_id`, Rybbit `fdbcfa3`), CRM ; ❌ CMS | — |
| Réconciliation (`hub reconcile --ecarts`) : plan, statut d'essai, app par app, marche à suivre, non câblé, comptes en attente de preuve | ✅ 27 tenants, 0 écart le 08/11 | Hub `5786a72` |
| Webhooks app → Hub (signaux) | ⚠️ récepteurs en place ; reçus : 14 Prospection (rôles), 0 Notifuse | `17a6ad5` |
| Recharge et leads de bienvenue Prospection (`credit-leads`) | ✅ code en place, livré le 23/05/2026 ; non remesuré le 08/11 (aucun abonnement actif) | `b53c078` |

### Autres apps

- **Prospection** : même grille ; plan reçu (v2) ; statut d'essai à stocker côté app.
- **Analytics** : même grille, plan et statut stockés, aucune limite ; la marque blanche n'a pas de réglage par
  compte dans Rybbit (stockée seulement).
- **CRM** : même grille, plan stocké, aucune limite ; pas de réglage de marque blanche dans Twenty.
- **CMS** : pricing géré différemment (B2B service Robert) ; ni plan ni statut transmis (ligne « non câblé »
  de `hub reconcile`).

---

## Interdits côté code

Ces interdits s'appliquent à **toutes les apps** :

- ❌ Mur béton `402 Payment Required` sur une feature
- ❌ Compteur visible "il vous reste X mails / Y contacts / Y domaines"
- ❌ Menu A/B testing grisé "🔒 Pro" ou tout autre menu grisé
- ❌ Pop-up "passez Pro pour faire ça"
- ❌ Branding obligatoire qui dégrade les emails du client
- ❌ Toute limite enforced sur contacts / OAuth / seats / automation /
     historique / custom domains / A/B testing
- ❌ Affichage du timer trial AVANT J+2 (le délai 2j post-5mails doit
     rester INVISIBLE côté UI client)

## Acceptable côté code

- ✅ Bandeau trial visible UNIQUEMENT en phase 4+ (J+2 après 5 mails)
- ✅ Compte à rebours visible pendant les 15j (puis 30j si CB)
- ✅ Lien "Upgrade" pour ajouter CB
- ✅ Paywall lecture seule à expiration (mode dégradé)
- ✅ White-label custom = différenciation Business+ uniquement

---

## Maillage docs & tickets

### Source de vérité par sujet

| Sujet | Fichier source de vérité |
|---|---|
| Grille pricing + flow trial | **Ce doc** + `notifuse-veridian/CLAUDE.md` §Vision pricing |
| Contrat technique Hub↔apps | `veridian-hub/docs/CONTRAT-HUB.md` |
| Référence API exhaustive | `veridian-hub/docs/CONTRAT-HUB-API-REF.md` |
| BYO sending strategy | memory `project_email_sending_strategy.md` |
| Endpoint admin grant-unlimited | memory `project_grant_unlimited_endpoint.md` |
| Canary witness tenants | memory `project_canary_witness_tenants.md` |

### Tickets actifs

**Côté Notifuse** :
- `notifuse-veridian/todo/2026-05-20-pricing-plans-implementation.md` —
  ticket V37 (lots 1-3-4a-7 livrés, lots 4b/4c/4d/5/6 annulés post-pivot)
- `notifuse-veridian/todo/2026-05-21-trial-eligible-signal.md` —
  signal d'éligibilité 5 mails vers Hub
- `notifuse-veridian/todo/2026-05-21-paywall-degraded-mode-soft-deleted.md`
  — UX dégradée à l'expiration

**Côté Hub** :
- `veridian-hub/todo/2026-05-21-stripe-webhook-orchestrator.md` —
  endpoint webhook Stripe central
- `veridian-hub/todo/2026-05-21-trial-state-machine.md` — orchestration
  trial cross-app

### Memory utiles pour les agents

- `notifuse-veridian/memory/project_pricing_pivot_2026_05_21.md` —
  contexte complet du pivot (philosophie + grille + interdits + tickets)
- `notifuse-veridian/memory/project_pricing_plans_full.md` —
  **OBSOLÈTE 2026-05-21**, conservé pour mémoire (pointe vers le pivot)
- `notifuse-veridian/memory/project_email_sending_strategy.md` —
  pourquoi pas de cap email (BYO)
- `notifuse-veridian/memory/project_grant_unlimited_endpoint.md` —
  échappatoire admin pour passer un tenant en Enterprise lifetime

### CLAUDE.md liens vers ce doc

Les `CLAUDE.md` doivent référencer ce doc pour que les agents y
arrivent automatiquement quand ils touchent au pricing :

- ✅ `veridian-platform/CLAUDE.md` (racine) → section
  "💰 Pricing & trial cross-app" en place (2026-05-21)
- ✅ `notifuse-veridian/CLAUDE.md` → section "Vision pricing" déjà
  écrite (2026-05-21), à enrichir d'un pointeur vers ce doc
- ✅ `veridian-hub/CLAUDE.md` → section "💰 Pricing & trial" en place
  (2026-05-21) pointant vers ce doc + tickets actifs Hub
- ⏳ `veridian-prospection/CLAUDE.md` → idem quand la commercialisation
  Prospection démarre
- ⏳ `veridian-analytics/CLAUDE.md` → idem

---

## Changements

- **v1.2 (2026-11-29, Robert, VER-279)** : « tout doit etre natif et ouvert completement […] si je demande de provisionner un
  compte c'est qu'il doit etre en max et les curieux que je ne connais pas doivent avoir tout dans la limite du freemium ».
  Plan offert `provisionne_max` (compte créé par un admin ou le CLI) ; freemium tout ouvert, borné par ses limites chiffrées ;
  fin du « aucun plan par défaut » (22/11), de l'accès manuel à Academy (22/11) et des connexions fermées par défaut (25/11).
  Espace de l'assistant IA par plan : 200 Mo, 1 Go, 2,5 Go.

- **v1.0 (2026-05-21)** : création du doc, pivot pricing acté.
  Remplace l'ancienne grille dimensionnelle (Free 300mails/500contacts/
  1seat, Pro 10k/5k/5, Business 50k/25k/25) par la grille "tout
  illimité, paywall = durée".
- **v1.1 (2026-05-21 soir)** : consolidation 3 axes
  (Notifuse standalone / Prospection standalone / Bundles Veridian
  cross-app) + ajout valeur ajoutée annuelle (support prioritaire +
  onboarding accompagné + tutos). Notifuse Business **99€**, bundle
  Veridian Pro **49€** (-15%), bundle Business **149€** (-20%).
  Prix arrêtés par Robert. Refill leads dégressif Prospection détaillé
  (0,50€ → 0,04€/lead selon plan + volume). Plans offerts
  (`lifetime_site_vitrine`, `lifetime_partner`, `internal`) ajoutés
  comme exceptions managées par admin Hub.
  Sources de référence consolidées :
  `veridian-prospection/todo/2026-05-21-business-plan-pricing-features.md`
  + `veridian-hub/todo/2026-05-21-align-prospection-pricing-from-prosp-session.md`.
