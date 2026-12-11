# CONTRAT-HUB.md — Spec d'intégration des apps au Hub Veridian

> **Source de vérité** : ce fichier est gravé dans le marbre. Toute app branchée au
> Hub Veridian doit respecter ce contrat à 100 %. Les écarts sont de la dette
> trackée dans `veridian-infra/todo/TODO-LIVE.md`.
>
> **Audience** : agents Claude (Hub, Notifuse, Prospection, Analytics, CMS, futures
> apps), reviewers humains, Robert Brunon.
>
> **Compagnon** :
> - `SAAS-STANDARDS.md` (même dossier) — patterns cross-app (DB, auth, rôles,
>   audit log, soft delete, checklist d'audit). Migré depuis
>   `veridian-infra/docs/saas-standards.md` le 2026-05-22 (le Hub est le
>   centre des docs partagées). Ce contrat grave les **invariants** et le
>   **contrat HTTP** ; SAAS-STANDARDS grave les **patterns d'implémentation**
>   (modèles Prisma de référence, stack auth Next.js, checklist). Recouvrement
>   partiel assumé (HMAC §6.1, paywall §5.4, audit log §7) — les deux docs
>   restent maintenus.
> - `CI-ARCHITECTURE.md` — pipeline CI/CD cross-app. Idem, pas de duplication.
>
> **Versionnage** : `v1.9` (2026-11-07). Toute évolution majeure → bump version + section
> "Changements" en bas.
>
> **Compagnon technique** : `CONTRAT-HUB-API-REF.md` (même dossier, symlinké
> depuis la racine `veridian-platform/`). Référence exhaustive endpoint par
> endpoint : routes HTTP, schemas request/response, codes d'erreur, exemples
> curl reproductibles, tests obligatoires. **Lire en parallèle de ce contrat**
> pour toute implémentation. Le contrat ici grave les **invariants** et la
> **vision** ; l'API-REF grave la **technique**.
>
> **Compagnon billing** : `CONTRAT-BILLING.md` (même dossier, symlinké
> depuis la racine). Depuis v1.7 (2026-05-22), la partie **billing** du
> contrat — frontière Stripe, payload `update-plan`, dunning,
> réconciliation, articulation trial — est extraite dans ce fichier
> dédié, scopé aux **apps commerciales** (Notifuse, Prospection). Ce
> contrat-ci ne couvre plus le billing : §7.4 / §5.2 / §8bis renvoient à
> `CONTRAT-BILLING.md`.
>
> 🔥 **Règle absolue (gravée en v1.1)** : tout ce qui est décrit dans ce contrat
> fait l'objet d'un **contrôle accru en CI ET d'un smoke manuel via navigateur
> avant prod**. Cf §11.5 (Contrôle qualité obligatoire).
>
> 🔥 **Responsabilité agent (gravée en v1.2)** : un agent app qui s'écarte du
> contrat (invente un pattern non spécifié, choisit un default différent de
> celui gravé ici) doit **soit** ouvrir un ticket dans `veridian-hub/todo/`
> pour discussion, **soit** documenter explicitement l'écart dans son PR.
> Implémenter "à l'arrache parce que pas spécifié" est une faute professionnelle.
> Les defaults ci-dessous sont conservateurs et toujours sûrs en première
> implémentation.

---

## Table des matières

1. [Pourquoi ce contrat](#1-pourquoi-ce-contrat)
   - 1.4 [Hub source de vérité + résilience apps (v1.4)](#14-hub-source-de-vérité--résilience-apps-gravé-v14)
   - 1.4bis [Billing résilience niveau 1 (v1.6)](#14bis-billing-résilience-niveau-1-gravé-v16)
2. [Le modèle en 1 schéma](#2-le-modèle-en-1-schéma)
3. [Plans Veridian — matrice cross-app](#3-plans-veridian--matrice-cross-app)
   - 3.5 [Multi-membre = feature payante (v1.3)](#35-multi-membre--feature-payante-gravé-v13)
   - 3.6 [Apps self-serve vs client_only (v1.3)](#36-apps-self-serve-vs-apps-shadow-marketing-gravé-v13)
   - 3.7 [Modèle d'identité utilisateur cross-app (v1.4)](#37-modèle-didentité-utilisateur-cross-app-gravé-v14)
4. [Flow signup utilisateur](#4-flow-signup-utilisateur)
   - 4.4 [Cycle de vie d'un membre (v1.4)](#44-cycle-de-vie-dun-membre-gravé-v14)
   - 4.5 [Freemium personnel ↔ membre chez autrui (v1.4)](#45-articulation-freemium-personnel--membre-chez-autrui-gravé-v14)
5. [Endpoints obligatoires côté apps downstream](#5-endpoints-obligatoires-côté-apps-downstream)
   - 5.1–5.6 Endpoints standards
   - 5.7 [Cycle de vie tenant](#57-cycle-de-vie-tenant-machine-à-états)
   - 5.8 [Endpoints lifecycle (soft-delete / restore / purge / touch / usage-summary)](#58-endpoints-lifecycle)
   - 5.9 [Mode dégradé paywall obfusqué cross-app](#59-mode-dégradé-paywall-obfusqué)
   - 5.10 [Format d'erreurs standardisé](#510-format-derreurs-standardisé)
   - 5.11 [Idempotency-Key header](#511-idempotency-key-header)
   - 5.12 [Lookup user data depuis l'app (v1.2)](#512-lookup-user-data-depuis-lapp-downstream)
   - 5.13 [Localisation / i18n (v1.2)](#513-localisation--i18n)
   - 5.14 [Lookup runtime plan + cache + désync (v1.2)](#514-lookup-runtime-du-plan-tenant-côté-app-cache--invalidation)
   - 5.15 [Rotation api_key (v1.2)](#515-rotation-api_key-tenant)
   - 5.16 [Transfer ownership (v1.2)](#516-transfert-downership)
   - 5.17 [Quotas exposés au provision (v1.2)](#517-quotas-exposés-à-lapp-au-provisioning)
   - 5.18 [Sync membres tenant cross-app — Option C (v1.3)](#518-sync-des-membres-tenant-cross-app-option-c)
   - 5.19 [Retrait d'un membre (v1.3)](#519-retrait-dun-membre)
   - 5.20 [Restauration d'un membre (v1.3)](#520-restauration-dun-membre)
   - 5.21 [Seat overage — soft warning 7j (v1.3)](#521-seat-overage--soft-warning-7-jours)
   - 5.22 [Invitation cross-app workspace-level — P1 (v1.4)](#522-invitation-cross-app-workspace-level-gravé-v14)
6. [Authentification — 3 patterns](#6-authentification--3-patterns)
   - 6.5 [Convention env vars staging / prod](#65-convention-env-vars-stagingprod)
   - 6.6 [Mode dev local (SKIP_HMAC)](#66-mode-dev-local-skip_hmac)
6bis. [Autologin SSO-stack Veridian (3 couches)](#6bis-autologin-sso-stack-veridian-3-couches)
   - 6bis.1 [Vue d'ensemble — 3 couches dégradées](#6bis1-vue-densemble--3-couches-dégradées)
   - 6bis.2 [Couche 2 — détails techniques](#6bis2-couche-2--détails-techniques)
   - 6bis.3 [Couche 3 — détails techniques](#6bis3-couche-3--détails-techniques)
   - 6bis.6 [État au 2026-05-21 (audit cross-app)](#6bis6-état-au-2026-05-21-audit-cross-app)
   - 6bis.7 [Logout cross-app + scope cookie staging/prod (v1.5)](#6bis7-logout-cross-app--scope-cookie-par-environnement-gravé-v15)
7. [Webhooks app → Hub](#7-webhooks-app--hub)
   - 7.4 [Stripe → Hub → apps chaîne billing (v1.2)](#74-stripe--hub--apps-chaîne-billing-complète)
8. [Pilotage des plans + lifecycle depuis le Hub](#8-pilotage-des-plans-depuis-le-hub)
   - 8.5 [Admin lifecycle panel](#85-admin-lifecycle-panel)
   - 8.6 [Restriction réseau admin (Tailscale)](#86-restriction-réseau-admin-tailscale)
   - 8.7 [Config lifecycle ENV Hub](#87-config-lifecycle-env-hub)
   - 8.8 [Migration tenants existants vers v1.x (v1.2)](#88-migration-des-tenants-existants-vers-v1x)
   - 8.9 [Shadow marketing apps (v1.3)](#89-affichage-shadow-marketing-pour-les-apps-client_only)
8bis. [Trial state machine cross-app (v1.5)](#8bis-trial-state-machine-cross-app-gravé-2026-05-21)
9. [Inventaire features payantes par app](#9-inventaire-features-payantes-par-app)
10. [Matrice de conformité](#10-matrice-de-conformité)
11bis. [Permissions et droits utilisateur cross-app (v1.5)](#11bis-permissions-et-droits-utilisateur-cross-app-gravé-v15)
11. [Onboarding d'une nouvelle app](#11-onboarding-dune-nouvelle-app)
    - 11.5 [Contrôle qualité obligatoire (CI + smoke manuel navigateur)](#115-contrôle-qualité-obligatoire-règle-absolue)
12. [Tests d'intégration exigés](#12-tests-dintégration-exigés)
13. [Observabilité et logs standards](#13-observabilité-et-logs-standards)
14. [Versionnement et évolution](#14-versionnement-et-évolution)
    - 14.4 [Concurrent modification — optimistic locking (v1.2)](#144-concurrent-modification-optimistic-locking)
15. [Roadmap angles morts identifiés (v1.2)](#15-roadmap-angles-morts-identifiés)
16. [Changements](#16-changements)

---

## 1. Pourquoi ce contrat

Le Hub Veridian est l'**orchestrateur** du SaaS. Il owne :
- L'authentification utilisateur (Auth.js v5, signup centralisé)
- Le billing Stripe (1 customer humain, N subscriptions par app)
- Le provisioning à la demande des tenants côté apps downstream
- Le pilotage des plans (free → pro → enterprise + plans offerts manuels)
- Le routage auto-login (SSO Hub → app via magic link)

**Les apps downstream n'ont pas d'inscription publique.** Notifuse, Prospection,
Analytics, CMS ne sont **jamais** accessibles depuis une URL d'inscription. Tout
user humain passe par le Hub. Les apps reçoivent leurs tenants exclusivement via
le contrat HTTP documenté ici.

**Conséquence forte** : aucune app downstream ne stocke de mot de passe utilisateur.
Le password vit uniquement côté Hub (bcrypt). Les apps downstream authentifient les
users via **magic link uniquement** (pattern Notion / Vercel / Slack). Cf §6.

Si un agent ouvre une nouvelle session sur une app Veridian et trouve une page
`/signup` publique ou un champ password user dans la DB, c'est une faute
professionnelle à corriger immédiatement.

### 1.4 Hub source de vérité + résilience apps (gravé v1.4)

> 🔥 Règle fondamentale gravée en v1.4 (2026-05-21) suite au brainstorm
> Robert : le Hub est central **mais ne doit jamais être un single point
> of failure** pour les apps en lecture.

**Principe** :

- Le Hub est **source de vérité par défaut** pour :
  - L'identité utilisateur (`hub_user_id`, §3.7 et §3.8)
  - Le lien `user ↔ tenant` (`hub_app.tenant_members`)
  - Le plan billing (souscrit via Stripe sur le Hub)
  - Les invitations cross-app (`hub_app.cross_app_invitations`)
  - Les `tenant.status` / `tenant.deletedAt` côté Hub

- Chaque app downstream **doit pouvoir continuer de fonctionner** si le
  Hub est down, en mode dégradé "best effort" :
  - **Lookup plan** : colonne locale `tenants.plan` + cache TTL 5 min (§5.14).
    Si Hub down : l'app continue avec sa valeur en cache, log warning.
  - **Lookup membre** : 100 % local (`workspace_members`, `user_workspaces`).
    Hub propage en push (sync-member / attach-member), jamais consulté en lecture.
  - **Magic link déjà émis** : reste valide même si Hub down (token signé,
    pas de vérification serveur Hub au consume).
  - **Login user** : magic link consume = session JWT locale, pas de call
    Hub au moment du login.
  - **API key tenant** : 100 % locale (hash dans `workspaces.api_key_hash`).

- **Pas de retry infini bloquant côté app** :
  - Si une app doit appeler le Hub (webhook outbound, lookup user-by-email)
    et le Hub est down : retry 3× backoff exponentiel max, puis log + skip.
    Reconciliation via cron Hub niveau 3 (§5.18 vision long terme).

- **Webhooks app → Hub** : émis en best-effort.
  - Si Hub renvoie 5xx ou timeout : retry 3× backoff, puis stocke en outbox
    locale (`hub_webhook_outbox` table optionnelle) pour rejouer au boot.
  - Le Hub absorbe la duplication via `idempotency_key` (§5.11).

- **Webhooks Hub → app** : Hub idem.
  - Retry 3× backoff, puis log warning. Tenant reste autoritaire côté Hub.
  - Reconciliation via cron Hub niveau 3.

**Quand le Hub est en panne** (état au 2026-11-06) :

| Situation | Ce qui se passe | Niveau de preuve |
|---|---|---|
| Session d'app déjà ouverte | Elle continue : session locale, le Hub n'est pas consulté | Code lu (Prospection, Notifuse). Coupure réelle non aboutie : voir ci-dessous |
| Nouvelle connexion d'un client | Impossible par le Hub. C'est le prix de l'invariant §3.8, à mesurer face à la durée des sessions d'app | Déduit du flux |
| Lien déjà émis, ou appel direct à `issue-magic-link` | Fonctionne, l'app ne rappelle pas le Hub | Vu : 200 sur Prospection staging, sans preuve de coupure |
| Accès de secours opérateur, jamais client | Appel HMAC direct à `POST <app>/api/sso/issue-magic-link` avec le secret de l'app, depuis le bastion (`notifuse-admin magic-link` pour Notifuse) | Prospection staging vue, Notifuse par son CLI |

Une coupure réelle reste à faire : `hub-staging` ne simule rien (il dort derrière Sablier, et
Prospection staging appelle le Hub de **prod**), et `/etc/hosts` n'est pas modifiable dans le
conteneur. Pour l'éprouver : poser un `HUB_API_URL` injoignable sur `prospection-staging`, puis
contrôler une session ouverte.

**Conséquences directes pour les implémentations** :

1. **JAMAIS** d'appel Hub synchrone dans un hot path utilisateur (login, page
   protégée). Cache obligatoire (§5.14, §5.12.3).
2. **Pas de cascade Hub-down → app-down**. Les SLA sont indépendants.
3. **Source de vérité partagée mais idempotence stricte** : si Hub et app
   se contredisent ponctuellement, l'app trust sa valeur locale + reconciliation
   tardive. Robert préfère "Notifuse continue de fonctionner avec un membre
   ancien" plutôt que "Notifuse refuse toute écriture parce que Hub down".

**Anti-pattern interdit** :

```typescript
// ❌ INTERDIT — bloque l'user si Hub down
const plan = await fetch(`${HUB_API_URL}/api/users/${userId}/plan`);
if (!plan.ok) throw new Error("Hub unavailable");
```

```typescript
// ✅ AUTORISÉ — lecture locale, Hub propage en push
const plan = await db.tenants.findUnique({ where: { id: tenantId } }).plan;
// Le plan est tenu à jour par les webhooks Hub → app (POST /api/tenants/update-plan)
```

---

### 1.4bis Billing résilience niveau 1 (gravé v1.6)

> 🔥 Gravé en v1.6 (2026-05-22) suite au livrable Notifuse "lot H
> résilience billing niveau 1". Complète §1.4 : §1.4 dit "l'app continue
> sur son cache si Hub down" ; §1.4bis grave **comment l'app mesure la
> fraîcheur de ce cache** et ce qu'elle fait quand il devient trop vieux.
>
> 📦 Articulation billing : `CONTRAT-BILLING.md` §4.2 explique pourquoi
> ce mécanisme **ne contredit pas le fail-open billing** (la phase Dead
> bloque les writes mais jamais les reads, le downgrade reste toujours
> une décision explicite du Hub). La présente section reste la source de
> vérité du **mécanisme** `last_hub_sync_at` (générique, pas que billing).

**Problème adressé** : §1.4 autorise l'app à servir un plan en cache local
si le Hub est down. Mais un cache local n'a aucune valeur s'il est devenu
obsolète depuis des jours (downgrade Stripe non propagé, tenant suspendu non
reçu). Niveau 1 = l'app **mesure l'âge du dernier push Hub** et dégrade
progressivement au lieu de servir un cache mort en silence.

#### Le mécanisme — `last_hub_sync_at`

Chaque app downstream ajoute une colonne `last_hub_sync_at TIMESTAMPTZ` sur
sa table de plan tenant. Elle est **mise à jour à chaque mutation HMAC
reçue du Hub** (toute opération §5.x qui modifie l'état du tenant) :
provision, update-plan, suspend, resume, soft-delete, restore, touch,
attach-owner, attach-member, grant-unlimited.

Le timestamp est donc une **preuve fraîche que le lien Hub→app fonctionne**.
Il ne dépend pas d'un ping dédié : tout trafic HMAC légitime le rafraîchit.

#### Les 3 phases de fraîcheur

Le middleware paywall de l'app évalue l'âge de `last_hub_sync_at` à chaque
requête sensible :

| Phase | Âge | Comportement |
|---|---|---|
| **Fresh** | < 24h | Mode normal. Le cache plan local est considéré fiable. |
| **Stale** | 24h – 72h | Grace period optimiste : writes et reads passent normalement. Log `warn` rate-limité (ne pas spammer). Signal soft que le push Hub se dégrade. |
| **Dead** | > 72h | Writes bloqués : `503` + header `Retry-After: 3600` + body `error_code=hub_sync_dead`. Reads passent (best-effort, cohérent §1.4 "l'app reste lisible si Hub down"). |

**Seuils** : 24h (Fresh→Stale) et 72h (Stale→Dead). Constantes nommées
côté app (`HubSyncFreshThreshold` / `HubSyncDeadThreshold` chez Notifuse).

#### Code erreur partagé — `hub_sync_dead`

Nouveau code d'erreur cross-app, à ajouter à la table §5.10 :

| Code | HTTP | Sens | Headers |
|---|---|---|---|
| `hub_sync_dead` | `503` | L'app n'a pas reçu de mutation du Hub depuis > 72h. Le cache plan local n'est plus jugé fiable pour autoriser des écritures. | `Retry-After: 3600` |

Côté UX : un état `soft_deleted` connu localement **prime sur** `hub_sync_dead`
— si le tenant est déjà soft-deleted, on affiche le paywall soft-delete
habituel, pas une erreur d'infra. Les routes admin Hub (`/api/veridian/*` /
`/api/tenants/*`) sont **exemptées** du blocage Dead : le Hub doit toujours
pouvoir réveiller une app en lui poussant une mutation fraîche.

#### Pattern réplicable cross-app

Le mécanisme est volontairement générique. Notifuse l'implémente le premier
(migration V39 + `EvaluateHubSyncStatus`), mais il **peut être étendu tel
quel à Prospection, Analytics et CMS** pour une résilience cross-app
symétrique. Recette pour une nouvelle app :

1. Migration : ajouter `last_hub_sync_at TIMESTAMPTZ` sur la table de plan.
2. Toucher ce timestamp dans **toute** mutation HMAC §5.x reçue du Hub.
3. Middleware paywall : `EvaluateHubSyncStatus(last_hub_sync_at)` → Fresh /
   Stale / Dead avec les seuils 24h / 72h.
4. Sur Dead : `503 + Retry-After: 3600 + error_code=hub_sync_dead` sur les
   writes uniquement, exempter les routes admin Hub.

#### Limites assumées du niveau 1

Niveau 1 = **cache plan local + mesure de fraîcheur du push**. Il ne couvre
pas le cas où un webhook Stripe arrive sur un Hub qui tourne mais ne
propage pas (bug Hub, queue bloquée) : l'app verra le lien "Fresh" alors
que son plan est faux.

Le **niveau 2** (l'app vérifie l'état directement chez Stripe en fallback)
est **explicitement déprorisé par Robert (2026-05-21)** : over-engineering
pour le stade actuel. Trigger de réévaluation : 10+ clients payants.

---

## 2. Le modèle en 1 schéma

```
                    ┌───────────────────────────┐
                    │   USER (browser)          │
                    └────┬──────────────────┬───┘
                         │ 1. signup        │ 5. click magic link
                         │ + login          │    (auto-login app)
                         ▼                  ▼
                    ┌─────────────────────────────┐
                    │   HUB (app.veridian.site)   │
                    │                             │
                    │  - Auth.js v5 session       │
                    │  - bcrypt password (only)   │
                    │  - Stripe billing           │
                    │  - DB hub_app.tenants       │
                    │  - DB hub_app.users         │
                    │  - DB hub_app.subscriptions │
                    └────┬────────────────────┬───┘
                         │ 2. provision       │ 4. rebond signé
                         │    (HMAC)          │    (/api/auth/bounce)
                         │ 3. update-plan     │
                         │    (HMAC)          │
                         │ 6. webhook events  │
                         ▼  (Bearer token)    │
                    ┌─────────────────────────────┐
                    │   APP DOWNSTREAM            │
                    │   (Notifuse / Prospection)  │
                    │                             │
                    │  - DB tenants/workspaces    │
                    │  - DB user_workspaces       │
                    │  - JWT session (post magic) │
                    │  - PAS de password user     │
                    └─────────────────────────────┘
```

**Note clé** : depuis 2026-05-18, le **provisioning est on-demand**. Le signup
Hub ne crée AUCUN tenant côté apps. L'user atterrit sur `/dashboard` et clique
"Commencer l'essai gratuit" sur chaque carte d'app indépendamment.

---

## 3. Plans Veridian — matrice cross-app

### 3.1 Règle générale

Chaque app downstream supporte **3 à 4 plans payants/freemium** + **3 plans offerts
typés**. Les plans payants sont propres à l'app (Notifuse a ses limites email,
Prospection a ses limites leads, etc.). Les plans offerts sont **identiques cross-app**
pour permettre un reporting unifié.

### 3.2 Plans payants par app (3-4 max, dont freemium obligatoire)

Chaque app déclare ses plans dans son fichier `config/plans.ts` (ou équivalent).
La liste **doit** être exposée au Hub via le code du client TypeScript du Hub
(ex: `veridian-hub/lib/notifuse/types.ts` pour Notifuse — `NOTIFUSE_PLANS` array).

**Convention de nommage** : minuscules, snake_case ou kebab-case stable.

| Slot | Rôle | Exemples acceptés |
|---|---|---|
| `freemium` ou `free` | Plan gratuit obligatoire — point d'entrée par défaut au provisioning | `free`, `freemium` |
| `starter` (optionnel) | Plan payant entrée de gamme | `starter`, `basic` |
| `pro` | Plan payant principal — cible 70 % des conversions | `pro`, `business` |
| `enterprise` | Plan payant haut de gamme — quotas étendus ou illimités | `enterprise`, `scale` |

**Une app ne PEUT PAS avoir plus de 4 plans payants/freemium.** Si tu veux plus
de granularité, fais des add-ons (workflow credits, extra seats) mais pas des
plans en plus.

### 3.3 Plans offerts (obligatoires, identiques cross-app)

Tout app doit supporter **AU MINIMUM ces 3 plans non-Stripe** :

| Plan | Quand l'utiliser | Quotas attendus |
|---|---|---|
| `lifetime_site_vitrine` | Client qui a acheté un site vitrine Veridian — l'app est incluse à vie dans la vente | Équivalent au plan `pro` payant de l'app |
| `lifetime_partner` | Partenaire bizdev qui doit accéder à l'app gratuitement | Équivalent à `pro` ou `enterprise` selon l'accord |
| `internal` | Comptes internes Veridian (Robert, démo prospect, tests E2E) | Quota illimité — **ne PAS appliquer de paywall** |

**`provisionne_max` (Robert, 29/11/2026, VER-279)** : compte créé par Robert ou à sa demande (route admin, CLI `hub users:create`).
Ses mots : « si je demande de provisionner un compte c'est qu'il doit etre en max et les curieux que je ne connais pas doivent avoir
tout dans la limite du freemium ». C'est une marque du HUB (`metadata.plan_offert`), jamais une valeur du fil : l'app reçoit
`enterprise` + `grant_manual` (Academy : `entreprise` + `grant_manual`), donc rien à coder chez elle. Distinct d'`internal`
(équipe Veridian). Détail : `PRICING-VERIDIAN.md` « Plans offerts » ; règle : `lib/plans/provisionne.ts`.

**Critique** : ces plans sont **immune aux webhooks Stripe**. Si une subscription
Stripe expire ou est canceled pour un tenant qui a `plan IN (lifetime_*, internal)`,
le webhook **ne doit pas** downgrade le tenant à `free`. C'est ce que Notifuse a
implémenté via `plan_source` (cf `veridian-hub/app/api/admin/notifuse/update-plan/route.ts:23`).
**Cette protection est obligatoire pour toute app downstream.**

> 📦 Le **mécanisme billing** de cette immunité (les 3 plans offerts sont
> portés par `plan_source = grant_manual` dans le payload `update-plan` v2 ;
> un `update-plan plan_source=stripe`/`downgrade_auto` qui viserait un
> tenant `grant_manual` est rejeté `409`) est gravé dans
> **`CONTRAT-BILLING.md` §3.3 + §3.4**. La présente section ne fait que
> définir le **catalogue** des plans offerts cross-app.

### 3.4 Pricing target Robert (brainstorm, à figer plan par plan avec chaque agent)

> ⚠️ Section en cours d'élaboration — non figée. Chaque agent app doit remplir
> sa colonne et brainstormer avec Robert.

| App | Free | Starter | Pro | Enterprise |
|---|---|---|---|---|
| Notifuse | 1k emails/mois | À discuter | À discuter | À discuter |
| Prospection | 300 prospects | À discuter | À discuter | À discuter |
| Analytics | À définir | À définir | À définir | À définir |
| CMS | À définir | À définir | À définir | À définir |

**Bundle Veridian** (à concevoir post-brainstorm) : prix dégressif vs cumul des
plans individuels. Permet l'upsell "tu paies X pour Notifuse OU Y pour tout
Veridian (économise N €)". Spec à graver une fois validée avec Robert.

### 3.5 Multi-membre = feature payante (gravé v1.3)

> 🔥 Décision business 2026-05-19 : la notion de membre additionnel est **réservée
> aux plans payants**. Free/freemium = 1 user solo (le owner). Tout invité
> nécessite un upgrade.

**Quota seats par tier** (gravé dans `lib/pricing/plans.ts` champ `members_seats`) :

| Tier | Seats inclus (owner compris) | Apps cross-app |
|---|---|---|
| `free` / `freemium` | **1** (owner solo) | Notifuse free, Prospection free |
| `starter` (optionnel) | 1 ou 2 selon app | — |
| `pro` | **5** | Notifuse pro, Prospection pro, Veridian pro bundle |
| `business` / `enterprise` | **25** | Notifuse business, Prospection enterprise, Veridian business bundle |
| `lifetime_site_vitrine` | 5 (équivalent pro) | toutes apps |
| `lifetime_partner` | 25 (équivalent business) | toutes apps |
| `internal` | `unlimited` | toutes apps |

**Règle clé** : le quota seats est **cross-app**. Un user invité sur le tenant a
accès à TOUTES les apps souscrites par le tenant. Si l'user A invite B sur un
plan Veridian Pro, B voit Notifuse ET Prospection avec son magic link Hub.

Cf §5.18 pour l'endpoint `invite-member` Hub qui applique le quota.

### 3.6 Apps self-serve vs apps "shadow marketing" (gravé v1.3)

> 🔥 Décision business 2026-05-19 : les apps Veridian se répartissent en deux
> catégories selon le mode d'acquisition client.

**Apps self-serve** (`self_serve: true` dans le catalogue) :
- L'user peut s'inscrire au Hub, choisir un plan, payer via Stripe Checkout.
- Visibles **actives** dans le Hub Dashboard.
- Exemple : **Notifuse**, **Prospection**.

**Apps "client_only"** (`client_only: true` dans le catalogue) :
- L'app n'est PAS accessible via signup Hub direct.
- Réservée aux **clients qui ont acheté un site vitrine Veridian** (offert dans
  la vente, plan `lifetime_site_vitrine`).
- Visibles **grisées** dans le Hub Dashboard pour tout autre user, avec badge
  "Inclus avec un site Veridian".
- Au click : **modal explicative** + CTA vers `https://veridian.site/sites`
  (page marketing).
- Exemple : **Analytics**, **CMS**.

Cf §8.9 pour l'implémentation côté Hub Dashboard.

### 3.7 Modèle d'identité utilisateur cross-app (gravé v1.4)

> 🔥 Décision archi gravée 2026-05-21. Aligne le contrat avec l'existant
> Prospection/Notifuse et le P1 invitation Hub livré.

**Identifiants** :

- **`hub_user_id` = `hub_app.users.supabase_user_id`** (tranché le 2026-11-06) :
  UUID v4 unique, présent sur 100 % des comptes mesurés. C'est **le seul identifiant**
  qu'une app reçoit et stocke. Le nom de colonne est historique, sans lien avec
  Supabase. **`hub_app.users.id` n'est jamais envoyé** : c'est un cuid sur la moitié
  des comptes (il casse un `@db.Uuid`).
- **`<app>.users.id`** : UUID v4 local à chaque app. Reste la clé primaire
  des tables internes (FK `workspace_members.user_id`, etc.). **Pas de
  migration destructive.**
- **`<app>.users.hub_user_id`** : colonne **nullable** ajoutée côté chaque app.
  Stocke le `hub_user_id` correspondant. Index unique. Backfillé au
  premier contact (provision, attach-member, sync-member, magic link consume).
- **Email** : clé de jointure de secours. Source de vérité canonique
  cross-app pour le **lookup** (jamais pour la PK).

**Règles de jointure** :

1. **Hub appelle une app** : utilise `email` ET `hub_user_id` dans le body
   (les 2 toujours présents). L'app résout :
   - `hub_user_id` matche un row local → use it.
   - Sinon `email` matche → backfill `hub_user_id` + use it. Ce repli n'est sûr que
     parce que le Hub n'appelle jamais une app pour une adresse non prouvée (§3.8).
   - Sinon → crée user local (`hub_user_id` filled, password = NULL, email_verified = NULL).

2. **App appelle Hub** : utilise `email` ou `hub_user_id` selon disponibilité.
   Si l'app n'a pas encore le `hub_user_id` (legacy user), email suffit
   (le Hub résout côté lui).

3. **App appelle app** : interdit. Tout cross-app passe par le Hub.

**Migration legacy** :

- Les users Prospection / Notifuse créés AVANT 2026-05-21 ont `hub_user_id = NULL`.
- Au premier passage du Hub (provision tenant ou attach-member), backfill atomique :
  ```sql
  UPDATE users SET hub_user_id = $1
  WHERE id = (SELECT id FROM users WHERE email = $2 LIMIT 1)
    AND hub_user_id IS NULL;
  ```
- Si plusieurs users locaux ont le même email (cas pathologique pré-RGPD) :
  log warning, prend le plus récent, ouvre ticket dette.

**Garde-fous** :

- **JAMAIS** réutiliser un `hub_user_id` pour deux users locaux différents (unique).
- **JAMAIS** changer le `hub_user_id` d'un user existant sans audit + migration explicite.
- **JAMAIS** dépendre de `<app>.users.id == hub_app.users.id`. Les UUIDs
  sont distincts par construction.

**Conséquences sur les endpoints contractuels** :

- Tous les endpoints `/api/tenants/*` et `/api/veridian/*` qui prennent un
  user en paramètre **doivent** accepter (et stocker) `hub_user_id`.
- Response inclut `app_user_id` (id local app) pour traçabilité côté Hub.
- Webhooks app → Hub incluent `hub_user_id` quand connu, `email` sinon.

**Fallback Hub-down** : les apps continuent de fonctionner avec leurs `users.id`
locaux. La colonne `hub_user_id` est utile pour Hub seulement.

### 3.8 Le Hub, seule source de vérité des utilisateurs (gravé v1.8, précisé v1.9)

> Décision Robert du 2026-11-06. Prévaut sur toute mention contraire de ce contrat.

**Invariant, commun à Notifuse, Rybbit, Prospection et Twenty** : créer, modifier ou
supprimer un utilisateur, son email, son nom, un membre ou un plan se fait **uniquement
au Hub**. Les tables `users` locales restent, comme des copies alimentées par le Hub.

- **Interdit dans une app** : inscription, mot de passe utilisable, changement d'email,
  y compris par les écrans natifs d'un fork.
- **Reste local** : les clés API machine, et ce qui n'est pas de l'identité.
- **Suppression d'un compte** (`hub delete-tenant`, `lib/apps/deprovision.ts`) : avant de retirer le compte, le Hub
  retire ses espaces dans les apps. Prospection : soft-delete §5.8.1, purge à 90 jours (immédiate pour un compte de
  test). Notifuse : `DELETE /api/tenants/<slug>`, que Notifuse traite en soft-delete. Twenty : `DELETE
  /api/tenants/<tenant Hub>`. Rybbit (27/11) : `DELETE /api/tenants/<tenant Hub>` ; `purge` si tous les membres sont des
  comptes de test, sinon `conserve` (accès coupé, organisation suspendue, sites et rapports gardés, fils Mon IA supprimés). Un échec
  d'app ne bloque pas la suppression au Hub, il est rendu dans `apps` et `hub reconcile` le voit. Test :
  `__tests__/lib/apps/deprovision.test.ts`.
- **Exception opérateur** : l'accès de secours du §1.4, jamais pour un client.

**Aucun lien vers une app sans adresse prouvée.** Toute route du Hub qui mène à une
session d'app passe par `denyUnlessEmailProven` (`lib/auth/email-proof.ts`, vérifié par
un test qui échoue sur toute nouvelle route non gardée). L'impersonation admin en est
exemptée, parce qu'elle est tracée.

**`email_proven: true`** : le Hub l'ajoute au corps signé de `issue-magic-link` et de
`provision`, seulement si `emailVerified` est posé en base au moment de l'appel. Absent
signifie « non attesté », y compris pour une impersonation. Une app ne relie un compte
existant par email que si ce champ est présent ; sinon elle se fie au seul `hub_user_id`.
Une app qui n'a pas de lien par email peut l'ignorer.

Valent preuve : un fournisseur OAuth qui certifie l'adresse (Google : `email_verified` ;
Microsoft : revendication `xms_edov`, fournisseur inactif en prod tant que
`MICROSOFT_OAUTH_CLIENT_ID` est absent). Une telle connexion sur un compte non prouvé annule
le mot de passe préexistant et invalide les sessions déjà émises. Valent aussi : le lien par
mail cliqué **dans une session de ce compte** (un scanner de mail ou une victime ne valident
rien), un reset de mot de passe, une invitation adressée à cette adresse.

**La preuve est liée à l'adresse** : le lien de preuve (48 h, haché) ne vaut que pour l'adresse
pour laquelle il a été émis ; changer d'adresse l'invalide. **Un fournisseur OAuth ne relie
jamais un compte existant sur une adresse qu'il n'atteste pas**, sauf si la liaison existe déjà.

**`revoke_sessions: true`** sur `POST /api/hub/users/sync` : coupe toutes les sessions de
l'utilisateur dans l'app, sans toucher au compte. Envoyé par « se déconnecter partout » et par un
changement de mot de passe.

**Endpoints que chaque app expose au Hub** (HMAC §6.1) :

| Endpoint | Corps | Réponse |
|---|---|---|
| `GET /api/hub/users` | vide, signature sur `${ts}.` | `{ users: [{ hub_user_id, email, name }] }`, humains seulement |
| `POST /api/hub/users/sync` | `{ hub_user_id, name?, email?, deleted?, revoke_sessions? }` | 200, ou 404 `{ error: "user_not_in_app" }` |

Noms uniques pour toutes les apps : pas de route équivalente sous un autre chemin.

- `sync` retrouve le compte **par `hub_user_id` uniquement**, jamais par email, et
  n'applique que les champs présents. `deleted: true` coupe les sessions et l'accès.
- Le Hub ne pousse une adresse qu'une fois prouvée (`lib/identity/push-user.ts`).
- `hub reconcile` compare les comptes de chaque app au Hub (`lib/sync/identity-audit.ts`) :
  comptes sans Hub, comptes non reliés, écarts d'email ou de nom. Une app sans endpoint
  s'affiche `endpoint_missing`, jamais « aucun écart ».

---

## 4. Flow signup utilisateur

### 4.1 Vue d'ensemble (post 2026-05-18)

```
1. User → POST app.veridian.site/api/auth/signup { email, password }
   → Hub crée hub_app.User (bcrypt password), AUCUN tenant downstream créé.

2. User redirigé vers /dashboard
   → Affiche cartes "Notifuse" / "Prospection" / etc. avec bouton
     "Commencer l'essai gratuit (15j)"

3. User click "Commencer l'essai gratuit" sur Notifuse
   → POST /api/tenants/start { app: "notifuse" }
   → Hub vérifie idempotence (court-circuit si déjà provisionné)
   → Hub appelle POST notifuse/api/tenants/provision (HMAC)
   → Notifuse crée workspace + user owner + api_key
   → Hub stocke api_key + workspace_id dans hub_app.tenants
   → Front ouvre `open_url` (`/login?next=`, le rebond signé) dans un nouvel onglet

4. User a un workspace Notifuse fonctionnel, trial 15j, plan "free".
   Ses prochains clics "Open Notifuse" depuis le Hub passent par
   le rebond signé du Hub (`lienApp('notifuse')`, §5.6), qui exige une session à adresse prouvée.
```

### 4.2 Endpoints Hub côté user

| Endpoint Hub | Auth | Rôle |
|---|---|---|
| `POST /api/auth/signup` | aucune | Créer compte Hub. Pas de provisioning. |
| `POST /api/auth/callback/credentials` | aucune | Login Auth.js v5 (cookie session JWT). |
| `POST /api/tenants/start { app }` | session user | Provisionner UNE app à la demande, idempotent. |
| `POST /api/tenants/retry` | session user | Re-tenter le provisioning si une app a échoué. |

### 4.3 Invariants

- **Le Hub ne stocke jamais le password d'un user en dehors de `hub_app.User.account.access_token` (hash bcrypt).** Aucune app downstream ne reçoit le password.
- **Le `tenant_id` est généré par le Hub** (UUID v4) et est la clé de jointure cross-app. Les apps utilisent ce `tenant_id` comme stable lookup pour leurs propres `workspace_id` internes.
- **Le user ne peut PAS provisionner pour quelqu'un d'autre.** `requireUser()` côté Hub garantit que `tenant_id` est lié au `userId` de la session.

### 4.4 Cycle de vie d'un membre (gravé v1.4)

> 🔥 Clarifie quand un user humain devient "membre" d'une app downstream.
> Tranche les ambigüités v1.3 qui mélangeaient tenant-level et workspace-level.

Un humain peut être lié à un tenant downstream de **2 manières exclusives** :

1. **Owner** : il a cliqué "Commencer l'essai" depuis son Hub Dashboard
   → Hub crée son tenant via `POST /api/tenants/provision` (§5.1)
   → L'app crée user + workspace + role=owner.
   → **C'est SON tenant.** Il peut inviter d'autres dessus (s'il a le plan
     qui le permet, cf §3.5).

2. **Membre invité** : un autre humain (l'inviter) l'a invité depuis SON
   tenant via le flow P1 invitation (§5.18). Au click sur le magic link :
   → Hub `POST /api/invitations/[token]/accept` crée le lien Hub.
   → Hub appelle `POST /api/veridian/workspaces/[id]/attach-member` côté app
     (§5.22 nouveau).
   → L'app crée user local si absent, ajoute au workspace_members avec
     le role demandé par l'invitation.

**Règles d'invariance** :

- Un user humain peut être **owner de plusieurs tenants** (1 par app self_serve
  qu'il a souscrite), ET **membre de N tenants tiers** simultanément. La
  table `hub_app.users` ne porte qu'**une** identité humaine; les rôles
  vivent dans `hub_app.tenant_members` côté Hub et `<app>.workspace_members`
  côté app.

- **Le signup Hub ne crée AUCUN tenant** ni AUCUN membership (cf §2 invariant
  provision on-demand depuis 2026-05-18). L'user atterrit sur `/dashboard`
  sans rien provisionné. C'est le premier click "Commencer" qui déclenche
  le `provision`.

- **Accepter une invitation NE crée PAS de tenant solo** pour l'invité.
  Il devient juste membre du tenant de l'inviter. Il n'aura son propre
  tenant que s'il clique lui-même "Commencer l'essai gratuit" sur la carte
  app depuis SON Hub Dashboard.

- **Un membre invité n'a pas de "trial" personnel sur ce tenant** : il
  hérite du plan du tenant (cf §3.5 — multi-membre = payant, donc le
  tenant qui invite est obligatoirement sur un plan payant). Son éventuel
  `trial_eligible` personnel (pour ouvrir son propre tenant solo) reste
  intact côté Hub.

### 4.5 Articulation freemium personnel ↔ membre chez autrui (gravé v1.4)

> 🔥 Tranche le cas "alice freemium chez elle, mais membre Pro chez Bob".

**Décision** : un user humain peut combiner sans conflit :
- 0 ou 1 tenant **owner** par app (`tenant.user_id = self`)
- 0 à N memberships **invité** dans des tenants tiers (`tenant_members.user_id = self`,
  `tenant.user_id != self`)

**Flow exemple** :

```
Alice signe sur Hub. Aucun tenant. Aucune app.
  → hub_app.users { id: U_alice, email: alice@x }
  → hub_app.tenants : 0
  → hub_app.tenant_members : 0

Bob invite Alice sur SON tenant Prospection (Bob est Pro).
  → hub_app.cross_app_invitations { invitee: alice@x, target_workspace: W_bob_prospection }
  → Alice click magic link, accepte.
  → hub_app.tenant_members { user_id: U_alice, tenant_id: T_bob_prospection, role: member }
  → Prospection.workspace_members { user_id: alice_local_id, workspace_id: W_bob_prospection, role: member, hub_user_id: U_alice }
  → Alice n'a TOUJOURS PAS son propre tenant Prospection.

Alice clique "Commencer l'essai gratuit" sur la carte Notifuse depuis SON dashboard.
  → POST /api/tenants/start { app: "notifuse" }
  → Hub provisionne tenant freemium Notifuse pour alice.
  → hub_app.tenants { id: T_alice_notifuse, user_id: U_alice, plan: free }
  → Notifuse.workspaces + Notifuse.users + Notifuse.user_workspaces (role=owner)
  → Alice a maintenant : 1 tenant owner Notifuse free + 1 membership Prospection chez Bob.

Alice clique aussi "Commencer l'essai gratuit" sur Prospection.
  → Hub provisionne tenant freemium Prospection pour alice.
  → C'est un AUTRE tenant que celui de Bob (distinct ids).
  → Alice a maintenant : 1 tenant owner Notifuse + 1 tenant owner Prospection (freemium)
                       + 1 membership Prospection chez Bob.
  → Côté Prospection.users : un seul row pour alice (hub_user_id matche),
    mais alice apparaît dans 2 workspaces différents.
```

**Conséquences** :

- Le quota seats du plan (cf §3.5) du tenant **payeur** compte uniquement
  les `tenant_members` de CE tenant. Le fait qu'alice ait son propre tenant
  freemium ailleurs n'utilise PAS de seat chez Bob.

- Si alice est freezed par soft warning (§5.21) sur le tenant de Bob, son
  tenant solo Notifuse reste 100 % actif. Les 2 sont indépendants.

- Si alice quitte le tenant de Bob (remove-member), son tenant solo
  Notifuse reste intact. Aucune cascade.

- **Identifiant utilisé pour le SSO** : peu importe le tenant cible, Alice
  utilise toujours sa même session Hub (`U_alice`). Le magic link Hub →
  app passe le `hub_user_id` + le `workspace_id` cible.

**Fallback Hub-down** : alice peut toujours se logger à Notifuse (magic
link déjà émis) et à Prospection (idem). Chaque app résout son user
local par `users.hub_user_id` ou email.

---

## 5. Endpoints obligatoires côté apps downstream

Chaque app doit exposer ces endpoints sous le préfixe `/api/tenants/*` (ou
versionné `/api/v1/tenants/*` à partir du jour où on bumpe v2).

| # | Endpoint | Auth | Trigger | Obligatoire ? |
|---|---|---|---|---|
| 1 | `POST /api/tenants/provision` | HMAC Hub | User click "Commencer" | ✅ |
| 2 | `POST /api/tenants/update-plan` | HMAC Hub | Admin change plan / Stripe webhook | ✅ |
| 3 | `POST /api/tenants/attach-owner` | HMAC Hub | Hub répare un tenant cassé | ✅ |
| 4 | `POST /api/tenants/suspend` | HMAC Hub | Stripe webhook → past_due/canceled | ✅ |
| 5 | `POST /api/tenants/resume` | HMAC Hub | Stripe webhook → resumed | ✅ |
| 6 | `GET /api/tenants/{id}/health` | HMAC Hub | Cron Hub 1×/h ou check manuel | ✅ |
| 7 | (supprimé) `POST /api/workspaces.generateMagicLink` | Bearer api_key | Remplacé par le rebond signé (§5.6) | n/a |
| 8 | `DELETE /api/tenants/{id}` | HMAC Hub | `hub delete-tenant` (suppression d'un compte au Hub) | ✅ Notifuse (soft-delete), Twenty ; Prospection passe par le soft-delete §5.8.1 |
| 9 | `POST /api/sso/issue-magic-link` | HMAC Hub | Bounce OAuth depuis Hub (cf. §6bis.8.3) | ✅ |

**Analytics, provisionnement dès l'ouverture (26/11, parente, défaut remonté par Analytics)** : `POST /api/tenants/provision`, signé
§6.1.1, corps `{ hub_user_id, email, name, hub_tenant_id, organization_name }`. L'app crée (ou retrouve) la personne PAR son `hub_user_id`
(jamais par l'adresse ; adresse déjà prise par un autre compte : `409 email_conflict`) et l'organisation dont elle est propriétaire,
reliée à `hub_tenant_id` (même règle que `link-hub` : jamais écrasé) ; idempotent ; `200 { organization_id }`. Aucun site n'est exigé :
le client entre dans une organisation vide. Le Hub l'appelle depuis `ouvrir` et `app-access` (adresse prouvée seulement,
`lib/analytics/provision.ts`) et note `metadata.analytics.workspace_id`. Route absente (404 sans JSON) : « attente » nommée, rien d'inventé.

### 5.1 `POST /api/tenants/provision`

> **Identifiant d'espace Mail (25/11)** : choisi par le Hub, tiré de l'id du tenant (`workspaceIdDuTenant`), jamais de l'adresse ; un espace déjà noté garde le
> sien. Avant : le début de l'adresse coupé à 20 caractères, `contact@a.fr` et `contact@b.fr` visaient le même. Mesuré le 25/11 : 0 client touché, 0 début
> partagé, 0 entrée chez un autre. `POST /api/notifuse/create-tenant` (identifiant choisi par l'appelant, sans appelant) est retiré. Cas 36.

**Idempotent.** Si appelé 2× avec le même `tenant_id` + `owner_email`, retourne
`created: false` mais reste fonctionnel (magic_link régénéré).

**Request** :
```json
{
  "tenant_id": "string (UUID v4 généré par le Hub)",
  "owner_email": "string (email du user humain)",
  "workspace_name": "string (display name, max 32 chars)",
  "plan": "free|freemium|starter|pro|enterprise|lifetime_site_vitrine|lifetime_partner|internal",
  "metadata": {
    "hub_user_id": "string (User.id côté Hub)",
    "stripe_customer_id": "string (optionnel)"
  }
}
```

**Response 200** :
```json
{
  "tenant_id": "string (echo)",
  "workspace_id": "string (id app-side, peut différer)",
  "owner_user_id": "string (id du user owner côté app)",
  "owner_email": "string (echo)",
  "api_key": "string (à stocker côté Hub)",
  "api_key_email": "string (email technique de l'api_key)",
  "plan": "string (echo)",
  "created": true,
  "magic_link": "string (ancien champ de Notifuse, ignoré par le Hub : l'ouverture passe par le rebond, §5.6)"
}
```

**Comportement obligatoire** :
- Crée l'`owner_email` comme `user` (jamais comme `api_key`) si pas déjà présent.
- Le user owner est attaché au workspace avec `role = "owner"`.
- L'`api_key` retournée est attachée au workspace avec `role = "member"` (pour les
  appels machine-to-machine du Hub plus tard).
- **Conflit owner** : si `tenant_id` existe avec un `owner_email` différent → 409
  Conflict, **jamais** d'écrasement silencieux.
- **Plan invalide** : 400 Bad Request avec la liste des plans supportés.

### 5.2 `POST /api/tenants/update-plan`

> 📦 **Spec extraite vers `CONTRAT-BILLING.md` v2.0 (2026-05-22).**
> L'endpoint `update-plan` est un endpoint **billing** : son schéma de
> payload, son versionnement, ses invariants et ses codes d'erreur sont
> désormais gravés dans le contrat billing dédié.

L'endpoint `POST /api/tenants/update-plan` (Hub → app, HMAC) reste **un
endpoint obligatoire** côté apps **commerciales** (Notifuse, Prospection).
Sa spec complète vit dans **`CONTRAT-BILLING.md` §3** — payload v2
versionné (`contract_version: "2.0"`), enum `plan` fermé, enum
`plan_source` à 4 valeurs (`stripe | stripe_trial | grant_manual |
downgrade_auto`), idempotence sur `idempotency_key`, immunité des plans
offerts.

L'immunité des plans offerts (un tenant `grant_manual` ne se fait pas
downgrader par un event Stripe) est aussi rappelée §3.3 ci-dessous.

**Analytics (Rybbit) et CRM (Twenty)** reçoivent `update-plan` depuis le 08/11 (Robert : la grille
s'applique aux apps). Même payload v2, plus `hub_user_id` (le propriétaire du tenant). L'app **stocke**
le plan, sans aucune limite (générosité maximale) ; seule la marque blanche est réservée à Business+.
Le Hub le pose par `hub plan --app analytics|crm`, à l'activation (`app-access`, première ouverture du
CRM) et à chaque abonnement Stripe d'un bundle (`lib/plans/app-plan.ts`), et le retient dans
`metadata.<app>_plan`. La découverte de l'app le rend, `hub reconcile` compare. Un refus n'écrit rien.
**Plan à la naissance d'un espace (29/11, VER-279, remplace « aucun plan par défaut » du 22/11)** : compte provisionné, son
plan offert (`enterprise`/`grant_manual`, Academy `entreprise`) ; curieux, `free`, que l'app a reçu au provisionnement et que le
Hub NOTE avec la source locale `freemium`, sans rien pousser. Jamais de `grant_manual` free sur le fil : Analytics l'immunise
(`updatePlan.ts`), le premier abonné resterait en free (défaut du 22/11).

### 5.3 `POST /api/tenants/attach-owner`

Suite au bug Notifuse 2026-05-17 où des tenants existaient sans owner humain
attaché → magic links cassés.

**Request** :
```json
{
  "tenant_id": "string",
  "owner_email": "string",
  "role": "owner|admin (default: owner)"
}
```

**Response 200** :
```json
{
  "tenant_id": "string",
  "owner_email": "string",
  "user_id": "string (créé ou existant)",
  "attached": true,
  "already_attached": false,
  "role": "owner"
}
```

**Comportement** :
- User n'existe pas → créer (`type: user`, sans password, sans email vérifié).
- Existe avec le bon role → `already_attached: true`.
- Existe avec un role différent → upgrade au role demandé.
- **Additif uniquement** : on ne retire jamais un owner existant. Pour transfert
  d'ownership, utiliser un futur endpoint `transfer-owner` (roadmap v2).

### 5.4 `POST /api/tenants/suspend` et `POST /api/tenants/resume`

**Suspend** :
```json
// Request
{ "tenant_id": "string", "reason": "billing_past_due|admin_action|quota_exceeded" }

// Response 200
{ "tenant_id": "string", "suspended_at": "ISO8601" }
```

**Comportement suspend** : marquer le tenant comme suspendu, bloquer tout accès
écriture côté app, **NE PAS** supprimer la data.

**Resume** :
```json
// Request
{ "tenant_id": "string" }

// Response 200
{ "tenant_id": "string", "resumed_at": "ISO8601" }
```

Annule l'effet de `suspend`. Idempotent.

### 5.5 `GET /api/tenants/{id}/health`

**Response 200** :
```json
{
  "tenant_id": "string",
  "workspace_id": "string",
  "status": "active|suspended|deleted",
  "owner_attached": true,
  "owner_email": "string (l'email actuellement owner côté app)",
  "owner_user_id": "string",
  "api_key_valid": true,
  "magic_link_capable": true,
  "members_count": 1,
  "plan": "string",
  "checked_at": "ISO8601"
}
```

**`magic_link_capable: false`** doit être renvoyé si :
- Pas d'owner humain attaché (cas du bug Notifuse).
- API key révoquée.
- Tenant soft-deleted.

Le Hub appelle cet endpoint en cron horaire pour les tenants actifs et stocke
le résultat (table `hub_app.tenant_health_check` à créer côté Hub, roadmap P2).

### 5.6 Ouverture de Mail par le rebond signé

Le Hub n'appelle plus `POST /api/workspaces.generateMagicLink` et ne lit plus `auto_login_url` (réponse de
provision comprise) : un test de contrat (`__tests__/contrat/mail-par-rebond.test.ts`) échoue si l'un des deux
réapparaît dans `app/`, `lib/`, `components/` ou `utils/`.

Le bouton « Ouvrir Mail » appelle `POST /api/admin/notifuse/magic-link` `{ tenantId }` (session à adresse prouvée,
propriétaire ou admin plateforme, workspace rattaché) et reçoit `{ url }` : `lienApp('notifuse')`, soit
`/login?next=<NOTIFUSE_API_URL>/console/`. Le navigateur passe par `/api/auth/bounce/prepare` puis `complete`, où
`issueMagicLinkForApp('notifuse', …)` émet le lien à usage unique, jamais le Hub lui-même. `POST /api/tenants/start`
rend de même `notifuse.open_url`. Aucun jeton n'est gardé ni rendu par le Hub.

### 5.7 Cycle de vie tenant (machine à états)

> 🔥 Gravé en v1.1 (2026-05-18). Source de vérité absolue du flow lifecycle.

```
                       [tenants.status × tenants.deleted_at × tenants.purge_eligible_at]

         (no row)
            │
            │ POST /api/tenants/start  (user click "Commencer essai")
            ▼
        ┌──────────┐
        │  active  │◀────────────────────────┐
        └────┬─────┘                         │
             │                               │ resume
             │ suspend (Stripe past_due,     │
             │          admin action,        │
             │          quota exceeded)      │
             ▼                               │
        ┌──────────────┐                     │
        │  suspended   │─────────────────────┘
        └────┬─────────┘
             │
             │ soft_delete (admin OU Stripe canceled OU trial expired confirmé)
             ▼
        ┌─────────────────────────────────────────────┐
        │  soft_deleted                               │
        │                                             │
        │  - tenants.deleted_at = NOW()               │
        │  - tenants.purge_eligible_at =              │
        │      NOW() + SOFT_DELETE_GRACE_DAYS         │
        │  - data INTACTE côté app                    │
        │  - accès user = paywall obfusqué (§5.9)     │
        │  - écritures bloquées                       │
        └────┬────────────────────────────────────────┘
             │
             │ ┌─────────────────────────────────────┐
             │ │ TOUCH (webhook tenant.touched)      │
             │ │ User détecté actif → repousse :     │
             │ │ purge_eligible_at =                 │
             │ │   NOW() + TOUCH_RESET_DAYS          │
             │ └─────────────────────────────────────┘
             │
             │ restore (admin click "Restore" — annule soft_delete)
             ▼
        ┌──────────────┐
        │  suspended   │  (l'admin doit ensuite resume manuellement)
        └──────────────┘

             OU si purge_eligible_at < NOW() ET aucun touch :
             ▼
        ┌──────────────────┐
        │  purge_eligible  │  visible dans /dashboard/admin/lifecycle
        │                  │  countdown vert/orange/rouge
        │                  │  ATTEND une action HUMAINE
        └────┬─────────────┘
             │
             │ purge (admin click "Purger maintenant" + confirm slug)
             │ JAMAIS via cron, JAMAIS auto.
             ▼
        ┌──────────┐
        │  purged  │  ligne DB conservée (audit), data effacée côté apps
        └──────────┘     status='purged', tous champs data-related = NULL
```

**Règles dures gravées** :

1. **Aucune transition automatique vers `purged`.** Seul un humain (Robert, ou
   un agent sur ordre explicite de Robert) déclenche `purge`. Aucun cron.
2. **`soft_delete` est immédiat et réversible** pendant toute la fenêtre
   `purge_eligible_at - now`.
3. **`restore` ramène vers `suspended`**, jamais directement vers `active`. C'est
   à l'admin de juger s'il faut `resume`.
4. **Le mécanisme `touch`** (§5.8.4) repousse `purge_eligible_at` à chaque
   signe de vie qualifié (cf §5.8.4 pour la définition exacte de "qualifié").
   Un tenant qui montre des signes de vie n'est jamais purgeable.
5. **Pendant `soft_deleted`, l'app reste accessible** mais en mode dégradé
   paywall obfusqué (§5.9). Le user voit son contenu floutés, peut payer
   pour réactiver, contacter le support.
6. **Stripe n'a aucun pouvoir de purge.** Un Stripe `subscription.deleted` peut
   au maximum déclencher `soft_delete`, jamais `purge`.
7. **Les plans `lifetime_*` et `internal` sont immune au `soft_delete` automatique
   par Stripe** (cf §3.3 immunité plan_source).

**Transitions légales** (un agent qui veut implémenter ça doit respecter cette
table — toute autre transition = 409 Conflict côté Hub et côté apps) :

| Depuis ↓ Vers → | active | suspended | soft_deleted | purge_eligible | purged |
|---|---|---|---|---|---|
| `(no row)` | ✅ provision | ❌ | ❌ | ❌ | ❌ |
| `active` | — | ✅ suspend | ✅ soft_delete | ❌ | ❌ |
| `suspended` | ✅ resume | — | ✅ soft_delete | ❌ | ❌ |
| `soft_deleted` | ❌ | ✅ restore | — | ✅ auto (timer) | ❌ |
| `purge_eligible` | ❌ | ✅ restore | ✅ auto (touch) | — | ✅ purge (humain) |
| `purged` | ❌ | ❌ | ❌ | ❌ | — |

### 5.8 Endpoints lifecycle

Tous obligatoires en v1.1. Tous sous HMAC Hub (§6.1). Remplacent le `DELETE
/api/tenants/{id}` ambigu de v1.

#### 5.8.1 `POST /api/tenants/{id}/soft-delete`

**Request** :
```json
{
  "tenant_id": "string",
  "reason": "admin_action|stripe_canceled|trial_expired|abuse|user_request",
  "purge_eligible_at": "ISO8601 (calculé par Hub via SOFT_DELETE_GRACE_DAYS)"
}
```

**Response 200** :
```json
{
  "tenant_id": "string",
  "soft_deleted_at": "ISO8601",
  "purge_eligible_at": "ISO8601 (echo)",
  "previous_status": "active|suspended"
}
```

**Comportement obligatoire côté app** :
- Marquer `deleted_at = NOW()` sur la ligne tenant/workspace.
- **NE PAS supprimer** la data (emails, leads, settings, owner, api_key, etc.).
- **Toutes les routes API en lecture** doivent désormais appliquer le mode
  dégradé §5.9 (obfuscation serveur des champs sensibles).
- **Toutes les routes API en écriture** doivent retourner `402 Payment Required`
  avec le body standard §5.10 (`{ error: "tenant_soft_deleted", upgrade_url: "<hub_pricing_url>" }`).
- Le rebond signé continue de fonctionner : c'est ce qui permet à l'user de revenir voir son paywall.
- Le user qui consomme un magic link reçoit une session JWT normale, mais
  toutes ses requêtes sont en mode dégradé.

**Idempotent** : si déjà `soft_deleted`, retourne 200 avec les valeurs actuelles
(no-op).

#### 5.8.2 `POST /api/tenants/{id}/restore`

**Request** :
```json
{
  "tenant_id": "string",
  "reason": "string (optionnel, audit)"
}
```

**Response 200** :
```json
{
  "tenant_id": "string",
  "restored_at": "ISO8601",
  "new_status": "suspended"
}
```

**Comportement** :
- Mettre `deleted_at = NULL`, `purge_eligible_at = NULL`.
- **Passer en `suspended`** (pas `active` — c'est à l'admin de resume manuellement).
- Lever toutes les obfuscations §5.9.
- Lever tous les blocages en écriture.

**Idempotent** : si déjà restauré, retourne 200.

**Erreur** : `409 Conflict` avec body `{ error: "tenant_not_soft_deleted" }` si
le tenant n'est pas en `soft_deleted`.

#### 5.8.3 `POST /api/tenants/{id}/purge`

> ⚠️ **HARD DELETE — IRRÉVERSIBLE.** Cet endpoint ne peut être appelé que par
> action humaine via l'admin Hub. Le Hub refuse l'appel si le tenant n'est pas
> en `purge_eligible` (i.e. `purge_eligible_at < NOW()` ET status `soft_deleted`).

**Request** :
```json
{
  "tenant_id": "string",
  "confirm_slug": "string (doit matcher le slug du tenant, anti-erreur)",
  "reason": "string (obligatoire, audit GDPR)"
}
```

**Response 200** :
```json
{
  "tenant_id": "string",
  "purged_at": "ISO8601",
  "rows_deleted": {
    "emails": 12453,
    "leads": 320,
    "user_workspaces": 2,
    "...": "..."
  }
}
```

**Comportement obligatoire côté app** :
- **DELETE physique** de toute la data tenant (emails, leads, settings,
  attachments, audit logs spécifiques au tenant, etc.).
- L'`api_key` est révoquée.
- Le workspace lui-même est supprimé.
- Optionnel mais recommandé : conserver une ligne `tenants` avec
  `status='purged'`, `purged_at=NOW()`, tous les champs PII NULL, pour audit
  GDPR (preuve que la suppression a eu lieu).

**Erreur** : `409 Conflict` avec `{ error: "tenant_not_purge_eligible", purge_eligible_at }`
si le tenant n'est pas éligible.

**Garantie** : un appel `purge` réussi n'a aucun rollback. La data est perdue
en dehors d'un restore complet du backup DB (qui n'est pas une procédure
opérationnelle — c'est un dernier recours).

#### 5.8.4 `POST /api/webhooks/<app>/tenant.touched` (app → Hub)

> 🔥 **Mécanisme "revient = repousse"**. Gravé en v1.1.

**Émis par l'app** à chaque détection de **session user authentifiée** sur un
tenant en `soft_deleted` :
- Magic link consommé (user qui clique le lien d'auto-login Hub→app)
- Cookie session JWT app valide qui hit une **route protégée nécessitant
  authentification** (pas les routes publiques, pas les requêtes anonymes)

**Faux positifs à éviter** :
- ❌ Ne pas émettre pour les bots / crawlers (User-Agent suspect, pas de cookie
  session valide).
- ❌ Ne pas émettre pour les health checks internes Hub.
- ❌ Ne pas émettre plus d'une fois par tenant et par jour (l'app debounce
  localement avec un cache 24h).
- ❌ Ne pas émettre pour une session sans `tenant_id` résolvable.

**Headers** : Bearer Hub webhook token (§6.3).

**Body** :
```json
{
  "event": "tenant.touched",
  "tenant_id": "string",
  "occurred_at": "ISO8601",
  "data": {
    "user_email": "string (optionnel, audit)",
    "user_action": "magic_link_consumed|session_route_hit",
    "route_hit": "string (optionnel, ex /api/leads)"
  },
  "idempotency_key": "string (uuid v4)"
}
```

**Comportement Hub** :
- Si tenant trouvé et status = `soft_deleted` :
  - `purge_eligible_at = NOW() + TOUCH_RESET_DAYS` (cf §8.7)
  - Status reste `soft_deleted` (pas de restore auto).
  - Log audit : `lifecycle.touched`, avec contexte.
- Si tenant trouvé et status ≠ `soft_deleted` : 200 OK no-op (futur-proof,
  si l'app touche par erreur).
- Si tenant introuvable : 404.

**Response Hub** :
```json
{
  "tenant_id": "string",
  "previous_purge_eligible_at": "ISO8601|null",
  "new_purge_eligible_at": "ISO8601",
  "status": "soft_deleted (echo)"
}
```

#### 5.8.5 `GET /api/tenants/{id}/usage-summary`

> 15/11/2026 : Prospection a supprimé cette route (`ed71da3`) ; le Hub ne l'appelle plus sur Prospection. Prospection a aussi supprimé `POST /api/tenants/{id}/credit-leads` et le Hub a retiré tout le flux refill leads (cf `CONTRAT-BILLING.md` §8.4). Restent inchangées côté Prospection : provision, attach-owner, sync-member, purge, soft-delete, restore, suspend, resume, update-plan, link-hub, freeze.

> 🔥 Gravé en v1.1. Permet à l'admin Hub de **voir l'usage agrégé d'un tenant**
> avant de purger, pour décision humaine éclairée.

**Auth** : HMAC Hub (§6.1).

**Response 200** :
```json
{
  "tenant_id": "string",
  "workspace_id": "string",
  "data_volume": {
    "rows_total": 13245,
    "size_mb_estimate": 42.7
  },
  "activity": {
    "last_user_activity_at": "ISO8601|null",
    "last_machine_activity_at": "ISO8601|null",
    "active_users_30d": 1
  },
  "domain_specific": {
    "...": "champs propres à chaque app, ex pour Notifuse: emails_sent_total, emails_last_30d"
  },
  "checked_at": "ISO8601"
}
```

Chaque app remplit `domain_specific` avec ses metrics pertinentes. Le Hub
affiche dans l'admin panel pour aider à la décision purge / restore.

### 5.9 Mode dégradé paywall obfusqué

> 🔥 Pattern cross-app obligatoire gravé en v1.1. Inspiré de Prospection
> (`src/components/ui/blurred-text.tsx` + `src/components/layout/paywall.tsx`).

#### 5.9.1 Quand activer

L'app downstream doit appliquer le mode dégradé dans les **3 cas suivants** :

1. Tenant en `soft_deleted` (cf §5.7 — déclenché par Hub).
2. Trial expiré (`trial_ends_at < NOW()`) sur plan freemium.
3. Plan insuffisant pour la feature requise (ex: user free essaie d'exporter en
   masse — feature pro+).

**Pas concerné** : tenants `lifetime_*` ou `internal` — ils n'ont jamais de
mode dégradé même si Stripe webhook leur envoie n'importe quoi.

#### 5.9.2 Comportement serveur (DEFENSE EN PROFONDEUR — JAMAIS faire confiance au front)

Sur **chaque route API en lecture** qui retourne des champs sensibles, l'app
doit **obfusquer côté serveur** avant de répondre au client :

```ts
// Pattern de référence Prospection (src/app/api/leads/[domain]/route.ts:41-64)
if (degradedMode) {
  for (const field of SENSITIVE_FIELDS) {
    const val = record[field];
    if (typeof val === "string" && val.length > 0) {
      const cutoff = Math.max(1, Math.floor(val.length * 0.33));
      record[field] = val.slice(0, cutoff) + "•".repeat(val.length - cutoff);
    }
  }
}
```

**Convention** : les 33 % premiers caractères en clair, le reste remplacé par
bullets Unicode (`•`) — garde la longueur visuelle.

Sur **chaque route API en écriture**, l'app retourne `402 Payment Required` :

```json
{
  "error": "tenant_paywall",
  "reason": "soft_deleted|trial_expired|plan_insufficient",
  "upgrade_url": "https://app.veridian.site/pricing?plan=...&redirect=...",
  "support_url": "https://app.veridian.site/contact"
}
```

#### 5.9.3 Comportement UI (cosmétique en plus de la sécurité serveur)

Composant `<BlurredText>` qui pose `blur-[4px]` sur les caractères au-delà du
ratio visible. **C'est cosmétique uniquement** — la data réelle ne doit JAMAIS
arriver côté client en clair quand le mode dégradé est actif.

Composant `<Paywall>` (modale) qui s'affiche sur :
- Premier load de l'app (auto).
- Click sur une action premium (export, détail, écriture).
- Click sur un CTA "Débloquer".

**Spec de la modale** (alignement visuel cross-app) :
- Backdrop noir 60 % + blur backdrop.
- Card centrée max-width 3xl (768px).
- Header : badge rouge "X jours restants" ou "Compte désactivé".
- Body : 3 plans côte à côte (extend trial / pro / enterprise — ou équivalent
  par app).
- Footer : "Paiement sécurisé par Stripe. Annulation à tout moment."
- Bouton CTA → redirige vers Hub `/pricing?plan=<id>&redirect=<app_url>`.
- Bouton "Contacter le support" → `mailto:` ou Hub `/contact`.

#### 5.9.4 Liste des champs sensibles par app

> 🚧 À remplir par chaque agent app dans son `<app>/docs/features-by-plan.md`.

Format standard :

```markdown
# Champs sensibles (obfuscation paywall)

## Routes serveur impactées
- GET /api/<resource>/...
- POST /api/<resource>/... (écriture → 402 paywall)

## Fields à obfusquer (constant SENSITIVE_FIELDS dans le code)
- `phone`
- `email`
- `dirigeant`
- ...

## Format obfuscation
- 33% premiers caractères en clair + bullets • pour le reste
```

### 5.10 Format d'erreurs standardisé

> 🔥 Gravé en v1.1. Toute réponse d'erreur HTTP côté app **doit** respecter ce
> format. Sinon le Hub log un warning observable (§13) et peut bloquer le merge
> en CI.

```json
{
  "error": "string (code machine-readable, snake_case)",
  "message": "string (description humaine FR, pour log/debug)",
  "details": {
    "...": "champs spécifiques au code d'erreur"
  }
}
```

**Codes standard cross-app** :

| Code HTTP | `error` | Quand |
|---|---|---|
| 400 | `invalid_payload` | Body JSON invalide ou champ manquant |
| 400 | `invalid_plan` | Plan inconnu (avec `details.allowed_plans`) |
| 401 | `unauthorized` | HMAC invalide ou timestamp drift > 5min |
| 401 | `api_key_revoked` | Bearer api_key révoquée |
| 402 | `tenant_paywall` | Mode dégradé actif (cf §5.9) |
| 403 | `forbidden` | Auth OK mais pas les droits |
| 404 | `tenant_not_found` | tenant_id inexistant côté app |
| 404 | `user_not_member` | user_email pas membre du workspace |
| 409 | `tenant_conflict_owner` | provision avec owner différent |
| 409 | `api_key_multi_workspace` | api_key partagée entre workspaces |
| 409 | `idempotency_key_replay` | webhook déjà traité (idempotence) |
| 409 | `transition_illegal` | transition lifecycle non autorisée (§5.7) |
| 409 | `plan_source_immutable` | tentative downgrade plan_source=lifetime_* |
| 409 | `tenant_not_purge_eligible` | purge appelé trop tôt |
| 422 | `validation_failed` | données sémantiquement invalides (email malformé...) |
| 429 | `rate_limited` | trop de requêtes (avec `details.retry_after_ms`) |
| 500 | `internal_error` | bug app (avec `details.request_id` pour debug) |
| 502 | `upstream_error` | dépendance externe (DB, Stripe) en panne |
| 503 | `service_unavailable` | maintenance planifiée |
| 503 | `hub_sync_dead` | aucune mutation Hub reçue depuis > 72h, cache plan local jugé non fiable pour les writes (avec header `Retry-After: 3600`) — cf §1.4bis |

### 5.11 Idempotency-Key header

> 🔥 Gravé en v1.1. Protection contre les replays côté `provision`, `update-plan`,
> `soft-delete`, `restore`, `purge`.

**Header** :
```
Idempotency-Key: <uuid v4>
```

**Comportement côté app** :
- Cache la réponse pendant 24h.
- Si même clé reçue dans la fenêtre : retourne la réponse cachée (200 ou erreur,
  identique au premier appel).
- TTL 24h, après quoi la clé peut être réutilisée pour une nouvelle opération.

**Stockage côté app** :
```sql
CREATE TABLE veridian_idempotency_keys (
  key TEXT PRIMARY KEY,
  response_status INT NOT NULL,
  response_body JSONB NOT NULL,
  expires_at TIMESTAMP NOT NULL
);
CREATE INDEX ON veridian_idempotency_keys(expires_at);  -- pour cleanup cron
```

**Cleanup** : un cron supprime les entrées `expires_at < NOW()` toutes les heures.

**Comportement Hub** : génère systématiquement un UUID v4 et le passe dans le
header pour chaque appel sortant qui mute un tenant. Côté Hub, log la
correspondance `idempotency_key → tenant_id + action` pour debug.

### 5.12 Lookup user data depuis l'app downstream

> 🔥 Gravé en v1.2. Permet à une app d'afficher "Bonjour Robert" sans inventer
> son propre store user.

#### 5.12.1 Endpoint Hub `GET /api/users/{hub_user_id}`

**Auth** : HMAC Hub (l'app appelle le Hub avec sa propre signature).

**Response 200** :
```json
{
  "hub_user_id": "string",
  "email": "string",
  "display_name": "string|null",
  "locale": "fr|en|... (default fr)",
  "created_at": "ISO8601"
}
```

**Response 404** : user inexistant ou purged.

#### 5.12.2 Default obligatoire si app n'appelle pas

Si l'app downstream n'a pas besoin d'afficher de données user au-delà de
l'email reçu au `provision`, **elle n'est PAS obligée** de hit cet endpoint.
Mais elle DOIT utiliser le `owner_email` du provision comme display, jamais
inventer un autre champ.

#### 5.12.3 Cache obligatoire côté app

Si l'app appelle `/api/users/<id>`, elle DOIT cacher la réponse **15 minutes
minimum** (cache local, in-memory ou DB) pour éviter de hammer le Hub à
chaque pageview.

Invalidation : webhook Hub→app `user.updated` (à implémenter v1.3 si besoin).

### 5.13 Localisation / i18n

> 🔥 Gravé en v1.2.

**Default obligatoire** : `locale = "fr"` partout sauf si explicitement
spécifié autrement.

**Provision payload** : champ `metadata.locale` optionnel. Si absent, l'app
DOIT défaulter à `"fr"`.

**Magic link** : les templates email (signin, welcome) sont en français par
défaut. Si l'app expose une UI multilingue, elle DOIT lire la locale soit
depuis le metadata provision soit depuis le Hub `/api/users/<id>` (cf §5.12).

**Standard pour les nouvelles locales** : codes ISO 639-1 (2 lettres
minuscules). Pas de `fr-FR`, juste `fr`.

### 5.14 Lookup runtime du plan tenant côté app (cache + invalidation)

> 🔥 Gravé en v1.2. Sans ce pattern, chaque agent va inventer son cache et
> on se retrouve avec 4 implémentations divergentes.

#### 5.14.1 Source de vérité = colonne locale app

L'app stocke le `plan` courant dans sa propre DB (`tenants.plan` ou
équivalent) ET le `plan_source` (cf §3.3). C'est la **seule source de vérité
lue par les routes en runtime**. Pas de call Hub à chaque request.

#### 5.14.2 Synchronisation initiale et mises à jour

- Au `provision` : Hub envoie `plan` initial → app écrit en DB.
- Au `update-plan` HMAC : Hub envoie nouveau `plan` + `plan_source` → app
  écrit en DB.
- L'app n'invente JAMAIS un changement de plan. Elle réagit uniquement aux
  appels Hub.

#### 5.14.3 Default conservateur si désync détectée

Si l'app détecte une incohérence (ex: tenant sans `plan` en DB mais avec une
`api_key` Hub valide) :
- **Default obligatoire** : traiter comme `plan='free'`, `plan_source='manual'`.
- Logger un warning observable (§13).
- Émettre webhook `tenant.desync_detected` vers Hub (le Hub peut alors
  re-pousser le bon plan via `update-plan`).

#### 5.14.4 Pattern d'enforcement runtime

```ts
// Pattern de référence cross-app pour enforcement plan
async function requireActivePlan(tenantId: string, minPlan: string) {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { plan: true, planSource: true, deletedAt: true, trialEndsAt: true },
  });

  if (!tenant) return { ok: false, reason: "tenant_not_found" };
  if (tenant.deletedAt) return { ok: false, reason: "tenant_soft_deleted" };

  // Plans offerts toujours OK
  if (["lifetime_site_vitrine", "lifetime_partner", "internal"].includes(tenant.planSource)) {
    return { ok: true, plan: tenant.plan };
  }

  // Trial expiré sur free
  if (tenant.plan === "free" && tenant.trialEndsAt && tenant.trialEndsAt < new Date()) {
    return { ok: false, reason: "trial_expired" };
  }

  // Plan insuffisant
  if (planRank(tenant.plan) < planRank(minPlan)) {
    return { ok: false, reason: "plan_insufficient" };
  }

  return { ok: true, plan: tenant.plan };
}
```

`planRank()` est une fonction app-locale qui retourne un int croissant (free=0,
starter=1, pro=2, enterprise=3, lifetime_*/internal=99).

### 5.15 Rotation api_key tenant

> 🔥 Gravé en v1.2. Indispensable si une `api_key` fuite (logs, screenshot,
> dev qui commit par erreur).

#### 5.15.1 `POST /api/tenants/{id}/rotate-api-key`

**Auth** : HMAC Hub.

**Request** :
```json
{
  "reason": "leak_suspected|periodic_rotation|admin_action"
}
```

**Response 200** :
```json
{
  "tenant_id": "string",
  "new_api_key": "string (à stocker IMMÉDIATEMENT côté Hub, l'ancienne est révoquée à la réception du 200)",
  "rotated_at": "ISO8601"
}
```

#### 5.15.2 Comportement obligatoire

- L'app génère une nouvelle `api_key`.
- L'ancienne reste valide **5 minutes** (overlap pour permettre au Hub de
  recevoir la response et stocker le new key sans race).
- Après 5 minutes, ancienne `api_key` → 401 `api_key_revoked`.

#### 5.15.3 Default conservateur si l'app n'a pas l'endpoint

Si l'app n'expose pas encore `rotate-api-key`, **fallback** : Hub appelle
`provision` à nouveau avec le même `tenant_id` + `owner_email` → l'app peut
soit retourner la même api_key (idempotent — INSUFFISANT pour rotation) soit
implémenter une variante `?force_new_key=true` à coder ad-hoc.

**Roadmap** : rotation api_key obligatoire dans v1.3 pour toutes les apps.

### 5.16 Transfert d'ownership

> 🔥 Gravé en v1.2. Mentionné en roadmap v1, figé maintenant.

#### 5.16.1 `POST /api/tenants/{id}/transfer-owner`

**Auth** : HMAC Hub.

**Request** :
```json
{
  "new_owner_email": "string",
  "reason": "business_sale|email_change|admin_action"
}
```

**Response 200** :
```json
{
  "tenant_id": "string",
  "old_owner_email": "string",
  "new_owner_email": "string",
  "transferred_at": "ISO8601"
}
```

#### 5.16.2 Comportement atomique obligatoire

- Création du `new_owner_email` comme user si pas déjà existant.
- Attachement avec `role = "owner"`.
- L'ancien owner passe à `role = "admin"` (PAS retiré — additif uniquement,
  cf §5.3).
- Webhook `tenant.owner_changed` émis vers Hub (cf §7.1).
- **Atomicité obligatoire** : transaction DB côté app. Soit tout réussit, soit
  rien ne change.

#### 5.16.3 Default si endpoint absent

L'app n'a pas encore l'endpoint → Hub utilise `attach-owner` (qui ne fait que
ADD, pas TRANSFER). C'est une dégradation acceptable : le nouveau owner
existe, l'ancien aussi. À l'admin Hub de noter l'écart manuellement.

### 5.17 Quotas exposés à l'app au provisioning

> 🔥 Gravé en v1.2. Évite de hardcoder les quotas dans chaque app.

#### 5.17.1 Body provision étendu

Le Hub peut envoyer (optionnel mais recommandé) un champ `quotas` dans le
body de `provision` :

```json
{
  "tenant_id": "...",
  "owner_email": "...",
  "plan": "pro",
  "quotas": {
    "emails_per_month": 50000,
    "leads_total": 10000,
    "members_max": 5,
    "storage_mb": 1024
  }
}
```

#### 5.17.2 Default conservateur si l'app ignore

Si l'app n'utilise pas le champ `quotas` (premier port v1.1 → v1.2), elle
**doit** :
- Lire son propre fichier `<app>/config/plans.ts` qui hardcode les quotas par plan.
- Ne JAMAIS dépasser ces quotas en runtime (enforcement local).
- Logger un warning si elle reçoit un `quotas` dans le body mais n'en tient pas
  compte (`WARN: provisional quotas ignored, using local config`).

#### 5.17.3 Source de vérité finale

Quand `quotas` est envoyé par Hub, **il prime sur le hardcoded local**. Permet
à Robert de booster un client sur un plan custom sans toucher le code app.

#### 5.17.4 Update quotas après provision

Pour modifier les quotas d'un tenant existant, le Hub appelle `update-plan`
avec un nouveau champ `quotas` (extension de §5.2). L'app le merge.

### 5.18 Sync des membres tenant cross-app (Option C)

> 🔥 Gravé en v1.3 (2026-05-19). Source de vérité = Hub. Les apps gardent leurs
> rôles internes (admin/member/visibility_scope pour Prospection, etc.) mais
> reçoivent les members via webhook Hub.

#### 5.18.1 Décision archi — Option C "modèle hybride"

Le Hub stocke le **lien minimal** `user ↔ tenant` dans une nouvelle table
`hub_app.tenant_members`. Chaque app downstream stocke ses propres `members`
internes avec ses propres rôles. Hub propage les nouveaux membres aux apps
via HMAC; chaque app applique localement.

**Le Hub ne gère PAS les permissions fines.** Il sait juste "ce humain peut
entrer dans ce tenant via SSO". L'app décide ce qu'il peut faire dedans.

#### 5.18.2 [DÉPRÉCIÉ v1.5] Endpoint Hub `POST /api/admin/tenants/<id>/invite-member`

> 🔥 Déprécié en v1.5 (2026-05-21). Remplacé par le flow P1 §5.22.
>
> **Raison** : §5.18.2 et §5.22 décrivaient le même flow self-service
> (UI Hub `/dashboard/team` → email magic link → accept → push membre app).
> Le P1 §5.22 est livré côté Hub (commits `857bdb3`, `186b59a`, `e8adb50`,
> `dce6f78`), plus complet (verify, revoke, audit), mieux structuré.
>
> **Migration** : tout flow qui voulait appeler §5.18.2 utilise désormais
> `POST /api/invitations/create` (§5.22.6 et `CONTRAT-HUB-API-REF.md` §INV-CREATE).
>
> **Gestion du quota seats** : déplacée à §5.21 (source de vérité unique pour
> la politique soft warning 7j). Le P1 §5.22 consume `/api/invitations/create`
> qui vérifie le quota et retourne 402 si dépassé selon §5.21.

L'endpoint `/api/admin/tenants/<id>/invite-member` ne sera **pas** implémenté.
Toute UI "inviter un membre" (admin Hub support ou user owner via dashboard
team) passe par le flow P1 §5.22.

#### 5.18.3 Endpoint app `POST /api/tenants/<id>/sync-member`

**Auth** : HMAC Hub (§6.1).

**Request** :
```json
{
  "user_email": "string",
  "hub_user_id": "string (Hub User.id, ref stable)",
  "role": "member|admin (default role, app peut le surcharger en interne après)",
  "invited_at": "ISO8601",
  "joined_at": "ISO8601"
}
```

**Response 200** :
```json
{
  "tenant_id": "string",
  "user_email": "string",
  "synced": true,
  "app_user_id": "string (id user côté app, peut différer de hub_user_id)",
  "app_role": "string (rôle effectif côté app — peut être supérieur si l'app a élevé)"
}
```

**Comportement obligatoire côté app** :
1. Crée le user app local s'il n'existe pas (type=user, sans password, email
   non vérifié — c'est le magic link Hub qui vérifie).
2. Ajoute le user au workspace tenant (Prospection : `workspace_members` avec
   rôle par défaut. Notifuse : `user_workspaces` avec rôle `member`).
3. Idempotent : si user déjà membre, retourne 200 sans rien changer.
4. **Ne JAMAIS retirer** un user existant (additif). Pour retrait, voir §5.19.
5. **Un accès retiré ne revient que par une adhésion neuve** (24/11/2026, servi par Academy) : `joined_at` postérieur au retrait, et
   pas dans le futur, sinon 409 `member_removed`. Date absente = rejeu, donc refus. Le Hub ne renvoie jamais un vieux `joined_at`
   (il n'appelle pas `sync-member` à ce jour) ; s'il le fait un jour, il envoie l'instant de l'adhésion en vigueur.

#### 5.18.4 Webhook app → Hub `tenant.member_role_changed`

Quand un app admin élève/abaisse un member en interne (ex: passer un member
Prospection à admin via UI Prospection), l'app **doit** émettre ce webhook
pour notifier le Hub (audit + cohérence cross-app).

**Le Hub n'est PAS autoritatif sur les rôles internes app.** Ce webhook est
informationnel uniquement. Hub stocke dans `tenant_members.last_known_app_role`
pour visibilité admin, mais ne change rien.

**Payload** :
```json
{
  "event": "tenant.member_role_changed",
  "tenant_id": "string",
  "data": {
    "user_email": "string",
    "old_role": "string|null",
    "new_role": "string",
    "changed_by": "string (email admin app)"
  },
  "idempotency_key": "uuid v4"
}
```

### 5.19 Retrait d'un membre

#### 5.19.1 Endpoint Hub `POST /api/admin/tenants/<id>/remove-member`

**Auth** : admin Hub ou owner du tenant.

**Request** : `{"email": "string", "reason": "user_request|admin_action"}`

**Response 200** :
```json
{
  "tenant_id": "string",
  "removed_email": "string",
  "removed_at": "ISO8601",
  "seats_used": 4,
  "seats_total": 5
}
```

**Comportement Hub** :
1. Soft delete `tenant_members.deleted_at = NOW()`.
2. Propage à chaque app via `POST /api/tenants/<id>/remove-member` HMAC.
3. Libère un seat pour le quota.

**Garde-fou** : impossible de retirer le owner. 409 `cannot_remove_owner`.
Pour transférer l'ownership, utiliser §5.16 (transfer-owner).

#### 5.19.2 Endpoint app `POST /api/tenants/<id>/remove-member`

**Comportement obligatoire** : soft delete localement (le user reste en DB
pour audit + restauration éventuelle), bloque ses accès en lecture/écriture
côté app. Sa data (leads créés, emails envoyés) reste attachée au tenant.

**CRM (Twenty), depuis le 23/11** (job crm v30, a0965d8) : l'appartenance et la fiche de membre (`workspaceMember`)
partent ensemble en suppression douce, par `remove-member` comme par `users/sync { deleted }` ; l'historique des auteurs
reste. `remove-member` rejoué répare une fiche oubliée et rend `removed: false`. Avant, la fiche survivait à
l'appartenance et l'espace ne chargeait plus pour ses autres membres. Contrôles : `membres-orphelins.sh` (dépôt du CRM),
cas 16 de la batterie.

> **Fusible du Hub (23/11, VER-203), levé** : `CRM_RETRAIT_FUSIBLE=1` fait retenir `users/sync { deleted }` vers le CRM
> tant qu'un espace vivant reste à la personne (`lib/apps/retrait-crm.ts`, doute = retenu) : sessions coupées, audit
> `crm.retrait.attente`, alerte. Rejeu : `hub crm-retraits --rejouer <hub_user_id>`, fusible à 0.

#### 5.19.3 Coupure, telle que servie (VER-245, 24/11/2026)

`lib/tenants/membres.ts` est le **seul écrivain** de `tenant_members` et de la suspension (un test le tient). `hub membre`
et `hub suspension` passent par lui.

- **Retrait** : au Hub d'abord (la porte MCP refuse au prochain appel), puis chaque app par son identifiant, **relue** par
  `by-email`. 200 : tout est coupé et relu. 207 : `avis` dit où ce n'est PAS coupé. Rejouer est sans effet de bord.
- **Il tient** : ni une reprise ni une invitation d'avant le retrait ne ramènent la personne ; ses invitations en attente
  expirent. Le Hub n'appelle jamais `sync-member`. Encore dans l'app : le relevé dit `retire_au_hub`, jamais `jonction`.
- **Suspension** : la porte MCP refuse tout outil d'app et tout programme, et exige un espace nommé si un autre est suspendu.
- **Ce que la suspension ferme DÉJÀ ouvert** (cas 57, PASSE en prod le 27/11, Academy a244873 ; 65 s par porte, propriétaire et membre, témoin d'une
  autre organisation) : Mail (session), Prospection (session, donnée de l'espace) et Academy (page de cours DANS l'espace) refusent dès la première
  lecture après la réponse ; la reprise rend tout sans reconnexion ; le témoin ne bouge pas. Academy suspendue répond 200 avec la coquille « Espace
  suspendu » : une porte se juge sur ce qu'elle rend, jamais sur le seul 200. Le retrait ferme Mail, Prospection et Academy pour le membre, rien pour le
  propriétaire. Épreuves `suspension-sessions` et `retrait-academy` vues échouer. CRM : cas 34 ; Analytics : cas 38.
- **CRM** (VER-254, v37, 25/11) : `suspend` et `resume` ferment et rendent sessions, clés, MCP, tâches de fond et webhooks. Suspendu : `issue-magic-link`,
  `attach-member`, `organisations/sync` répondent `423 workspace_suspended` ; le rebond le dit (« Espace suspendu »), le Hub n'émet rien d'une organisation
  suspendue, et réémet à la reprise. `409 not_suspended_by_hub` (espace fermé par un autre chemin) est DIT et sort des cibles ; `410` : rien à fermer. Cas 34.
- **Ce qu'un retiré tenait déjà** (25/11, cas 37 : 19 portes, 65 s chacune, propriétaire et autre membre témoins, chaque sonde vue lire jusqu'au bout
  quand on ne retire pas). Jamais « fermé » sans la porte nommée :
  - **Refusé dès la première lecture après la réponse** : porte IA (CRM, Mail, Prospection) ; CRM (v42) cookie, jeton (GraphQL, REST, identité, MCP),
    rafraîchissement, flux en direct, lien de connexion non consommé ; Mail session, boîte unifiée, lien non consommé ; Prospection session, donnée de
    l'espace, lien non consommé. Avant v42, cookie, jeton de 30 min et flux du CRM lisaient encore. Le Hub n'envoie plus `revoke_sessions` au retrait.
  - **Mail, fermés depuis 4539f91a** (25/11) : accès de boîte (IMAP) créé par la personne, flux `mail.events`. 19 portes sur 19, dernière lecture 0 ms.
  - **Ouvert, dit, non sondé** : clés API d'espace (convenu) ; CRM, lien de fichier signé, un jour au plus ; Analytics,
    clé d'organisation et liens de site (comptés, dits dans `avis`).
  - **Non mesurable par nous** : Academy, réservée (lu : sessions coupées et liens fermés au retrait, clés d'espace comptées) ; jetons que la personne
    ne tient pas (JWT Hub vers app, 5 min).
- **Analytics** (VER-260, 25/11) : `POST /api/tenants/:hubTenantId/remove-member` et `/api/tenants/suspend|resume`, par le TENANT Hub, jamais par un site : un
  seul appel, sans découverte (`by-email` ne montre que les sites visibles). `tenant_not_found` ou `user_not_in_app` : absent, sauf compte de cette adresse
  sans lien (`user_not_in_app` alors qu'il y entre encore) et sauf espace sans organisation reliée : `non_gere`, « NON FERMÉ » dans `avis`, 207. Il rend aussi
  les liens de site, dits dans `avis`, jamais coupés. Hors modules d'organisation : rien à décocher. Cas 38, en prod (25/11) : session, clé personnelle (REST, MCP), porte IA et lien non
  consommé refusés dès la réponse, 65 s, témoin intact ; suspendue, tout se ferme et les visites envoyées pendant sont comptées après la reprise.
- **Qui ne sait pas** (25/11) : `attach-owner`, Academy. Une app sans route ne se dit « absente » que si aucune des personnes visées n'y a de compte.
- **Clés API d'un retiré** : coupées seulement là où l'app le fait elle-même (Academy, depuis 8a026b3 le 26/11 : les clés `acad_` créées par la
  personne sont révoquées, celles d'un propriétaire restent ; `remove-member` rend `revoked_api_keys`, que l'avis du Hub dit à part).
  Ailleurs jamais coupées (des automatisations en vivent), toujours DITES. `remove-member` rend
  `active_api_keys` (toutes les clés actives de l'espace, hors clé du Hub) et `api_keys_url` (la page où les renouveler, en https sur
  `veridian.site`) ; `avis` les cite app par app, « non comptées » si l'app se tait. État du 24/11, lu dans le code : Academy rend
  `active_api_keys_created_by_member` (clés par auteur) ; Notifuse et CRM, clés d'espace sans auteur noté, pas encore rendues ;
  Prospection, une clé par espace tenue par le Hub ; Analytics, pas de retrait. Au Hub, connexions IA et poignées meurent au retrait.
- **Session d'organisation bornée** (VER-261, 25/11, cas 39) : ouverte par le fournisseur d'une organisation, elle n'ouvre QU'ELLE. La personne appartient aussi
  ailleurs (son propre espace compris) : refusée, et celle qui vit tombe à la lecture suivante (`lib/federation/borne.ts`). Elle ne branche pas d'IA, ne change
  pas le compte, ne fait rejoindre rien. Reste : une session d'APP ouverte par elle vit sa durée dans l'app ; un retrait la ferme.
- **Fournisseur sans domaine** (Infomaniak : `email_verified` faux) : `domaines: []`, portée `openid`, aucune adresse crue, aucun compte créé. Chacun relie
  (fournisseur, `sub`) dans Paramètres, par sa propre connexion récente ; un `sub` = une personne ; il se délie.
- **Salarié** (`lib/tenants/membre-seul.ts`) : membre d'une organisation réglée, sans espace à lui. Il voit les apps cochées, et ni un clic ni une IA ne lui créent
  un espace personnel (`user_not_in_app`, `membre_organisation`).
- **Invitation acceptée** : membre au Hub (rôle `member`, toujours) si l'espace est relié et si l'inviteur est propriétaire ou
  admin AU HUB ; 20 invitations par espace et par jour ; le propriétaire voit les arrivées dans le Hub. `inviter_user_id` =
  `hub_user_id`.
- **Risque restant** : une app compromise, avec son secret d'invitation, peut présenter un vrai propriétaire comme inviteur et
  faire entrer un compte en `member`. Parade prévue : sans poignée de délégation vivante de ce propriétaire, pas d'invitation.
- **Relevé** : `hub reconcile --appartenance` (lecture seule). Chaque écarté est nommé ; un compte qui ne se referme pas est
  NON ABOUTI.

#### 5.19.4 Rôle d'organisation porté par le Hub (VER-245 b.1) : §5.22 du contrat envoyé aux apps

Rôles du Hub : `owner`, `admin`, `member`, par organisation, seule source (`lib/tenants/roles.ts`). L'app les traduit (CRM : owner
et admin = Admin de l'espace relié, member = rôle par défaut).

- **Rebond** : `issue-magic-link` porte `organisations: [{ hub_tenant_id, role, version }]` dans le corps signé. Champ ou tenant
  absent : l'app ne change rien.
- **Changement** : `POST /api/hub/members/role { hub_tenant_id, hub_user_id, email, role, version }` → `{ applied, native_role }` ou
  `{ applied: false, reason: unchanged | not_member | stale | native_custom | last_admin }` ; 404 `tenant_not_linked`.
- **Version** : millisecondes, monotone par (tenant, utilisateur) ; l'app ignore une version déjà vue ou plus ancienne.
- **Relecture** : `by-email` rend `hub_tenant_id`, `hub_role` et `native_admin` (lu en base). « Appliqué » veut dire relu.
- **Jeton MCP** : `org_role` avec `tenant_id`, information seulement.
- **Apps** : CRM et Academy (propriétaire non modifiable chez elle : `native_custom`).
- L'app ne crée jamais d'appartenance, ne touche que l'espace relié, ne retire jamais le dernier admin.
- **Fermé par défaut** (`ROLE_PORTE`) : personne n'est promu chez un client sans Robert. Une organisation MARQUÉE de test au Hub est
  ouverte (`hub test-organisation poser|retirer`, 24 h, audité, refusé chez un vrai compte) : jamais une forme d'adresse.

#### 5.19.5 Délégation entre apps (VER-245 b.2)

- **Par défaut** (Robert, 25/11, `lib/delegation/etat.ts`, règle de lecture : rien n'est écrit chez personne) : un GESTE (Prospection vers CRM ou Mail) est
  actif dans toute organisation où les deux apps sont ouvertes ; un ÉVÉNEMENT (Mail vers CRM) l'est chez les organisations nées depuis le 26/11, et se
  propose aux autres. Toute coupure tient, suspension comprise. « Par défaut » n'est jamais dit consenti ; une portée élargie en sort. Cas 23.
- **Poignée** : au rebond, `issue-magic-link` porte `delegations: [{ hub_tenant_id, grant, expire_le }]` (30 jours, une par organisation)
  pour une app source d'une paire servie. L'app la garde dans sa session SERVEUR, jamais dans le navigateur ni dans un journal.
- **Échange** : `POST /api/delegation/jeton` `{ grant_type, subject_grant, audience, scope, motif? }`, en-têtes `X-Veridian-App`,
  `X-Veridian-Timestamp` (ms), `X-Veridian-Nonce` (16 à 128, usage unique), `X-Veridian-Hub-Signature` = HMAC-SHA256 du secret de l'app
  sur `ts.nonce.corps`. 200 `{ access_token, expires_in: 120, tenant_id, url }` (`url` = `aud`, l'adresse d'action). Le tenant vient de la poignée, jamais de l'app.
- **Refus** : 400 `invalid_headers`, `invalid_request` ; 401 `invalid_signature`, `timestamp_expired`, `nonce_replayed` ; 403
  `pair_not_allowed`, `target_not_served`, `grant_invalid`, `user_invalid`, `not_member`, `tenant_not_found`, `tenant_suspended`,
  `integration_off`, `app_not_open` ; 429 (`Retry-After`, 60 par minute, app et organisation) ; 503. `grant_invalid` : refaire un rebond silencieux.
- **État** : `POST /api/delegation/paires { subject_grant }`, même signature → `{ tenant_id, paires: [{ audience, etat, portees }] }`.
- **Jeton** : `sub`, `tenant_id`, `jti`, `aud` = MCP de la cible, `act = { sub: "app:<source>" }`, portées étroites (jamais `veridian`),
  120 s. La cible exige `act`, refuse un `jti` déjà vu, et garde l'idempotence chez elle.
- **Registre fermé** (`lib/delegation/paires.ts`) : cinq paires, aucune action destructive. Une cible s'ouvre (`DELEGATION_CIBLES`) après
  son « garde servie ». `crm@test` n'ouvre qu'aux
  organisations marquées de test au Hub : la preuve en prod, sans aucun client (`lib/delegation/ouverture.ts`).
- **Événements** : `notifuse>crm` (F3) se règle comme une liaison quand `DELEGATION_EVENEMENTS` l'ouvre (tous, une organisation, ou `@test`) ;
  allumer pose l'abonnement `message.received` chez Notifuse (`/api/hub/evenements/abonnement`), couper le retire. Le Hub reçoit sur
  `POST /api/evenements/notifuse` (Standard Webhooks, dédoublonné), ne garde ni objet ni corps. Champs de Mail (27/11) : `data.email` = le
  CONTACT rattaché au message (choisi par `match_type`), `data.from` = l'EXPÉDITEUR réel, `data.from_name` = son nom affiché. Le Hub relaie
  `email` = l'expéditeur (repli : le contact si `from` manque), `contact_email` = le contact quand il diffère, `nom`, `kind`, `match_type`,
  `subject` (tronqué à 200, comme dans les lots ; relayé, jamais gardé ni journalisé au Hub)
  (une collègue qui répond depuis une autre adresse a sa propre fiche). Il appelle `app_reponse_humaine` avec
  `sub = integration:<hub_tenant_id>`, `act.sub = app:notifuse`, `crm:tache.ecrire`, 120 s. **Reçu liaison éteinte, un événement est acquitté donc
  PERDU, c'est voulu.** Disjoncteur : 5 écritures en 10 min par contact. Jamais échangeable contre la poignée d'un utilisateur.
- **Écran** : `/dashboard/liaisons` (adresse stable, les apps y renvoient) : état, allumer, couper, sans IA.
- **Interrupteur** : `hub.integrations_lister` (tout membre), `hub.integrations_regler` (propriétaire, admin ; hors d'un programme). La
  première ouverture, et tout élargissement, demandent le clic du propriétaire sur une page du Hub. Aucun mail.
- **Coupure** : retrait, suspension et déconnexion d'un membre tuent ses poignées ; une suspension retire aussi les consentements.

#### 5.19.6 Organisation réglée une fois au Hub (VER-252)

- **Émission** : `POST <app>/api/hub/organisations/sync` (HMAC `ts.corps`) `{ hub_tenant_id, version, nom, type, marque, modules, membres, reglages }`,
  à chaque changement, vers les apps cochées seulement. `version` monotone, ne bouge que si le contenu bouge. `membres` ADDITIF : une absence
  ne retire personne ; `joined_at` = adhésion en vigueur. Réponse `{ applied, reason: unchanged | stale }`.
- **Nom** : `marque.nom_affiche` est celui que le propriétaire a CHOISI, ou null ; `nom` est le nom du compte au Hub. Une app ne se renomme que
  d'après `marque.nom_affiche`, et un null ne vide rien.
- **Relecture** : `GET <app>/api/hub/organisations/sync?hub_tenant_id=` → `{ version }`. « Appliqué » veut dire relu.
- **Rattrapage** : `POST /api/organisations/lire`, signé comme la délégation (nonce) : le même document, pour une app cochée.
- **Logo** : réencodé par le Hub (PNG, 512 px), servi à `/api/public/org/<tenant>/logo?v=<empreinte>` ; SVG refusé.
- **Réglage** : `/dashboard/organisation` (propriétaire, admin ; sans modules ni réglages d'app), `hub org regler|etat|importer`.
- **Pré-inscription** (VER-227 S1, `lib/tenants/preinscription.ts`) : `hub org importer` PRÉ-INSCRIT une adresse sans compte ou non prouvée
  (30 jours). Aucun mail. Au premier passage avec cette adresse exacte, PROUVÉE (tableau de bord, ou rebond vers une app), la personne rejoint
  l'organisation avec le rôle posé, et les apps cochées l'apprennent avant qu'elle y arrive. Un retrait annule ; seul un geste neuf la rouvre.
  Jamais depuis une session d'emprunt. `hub org preinscrits|annuler`, liste à l'écran.
- **Plusieurs adresses** (VER-227 S1b, `lib/adresses`) : une personne ajoute une adresse en prouvant, par un code reçu, qu'elle la tient. Une secondaire
  ne connecte pas, ne reçoit aucun lien : elle fait reconnaître (pré-inscription, fédération). Une adresse active n'appartient qu'à une personne, tenu
  par la BASE pour tous les chemins. Le code reçu dans une vraie boîte : NON PROUVÉ (pas de boîte d'épreuve).
- **Décocher une app réservée** (parente 25/11, `lib/organisations/{acces,decocher}.ts`, table `organisation_acces`, CRM et Academy) : ceux venus PAR
  l'organisation en sortent par `remove-member`, session ouverte comprise ; recocher les remet (l'émission porte une `joined_at` datée de la recoche).
  L'origine se note à l'émission qui fait entrer : déjà dans l'espace avant, invité à la main, app muette, ou membre d'avant cette note = « à la main »,
  gardé. Jamais le propriétaire. Rien n'est effacé. Un retrait refusé se refait au réglage suivant, réponse 207. Cas 35.
- **Changer d'adresse principale** (AD-M3, 25/11, `lib/adresses/{federation,promotion}.ts`, cas 32) : une secondaire PROUVÉE, par un code ou par le
  fournisseur de son organisation (elle se reconnecte devant lui, `prompt=login`, et il affirme exactement l'adresse demandée ; ni session ni lien n'en
  naissent). Le `hub_user_id` ne bouge pas, les apps suivent par `users/sync` ; l'ancienne devient un alias ; toutes les sessions tombent. Une app qui
  refuse l'adresse remet tout comme avant. Dans un domaine tenu par une organisation, elle seule prouve, à ses membres. Refusée, avant tout changement,
  à qui a un compte chez **Academy** (`APPS_PAR_ADRESSE`, `lib/adresses/garde.ts`), et PAR COMPTE ailleurs : un compte que l'app ne connaît que par son
  adresse (il en naîtrait un double), ou une app muette. La MÊME garde tient les réglages (« Votre email », `PATCH /api/account/profile`, cas 33).
  Mail (f1a2d839) et le CRM (v38) servent §5.19.7 depuis le 25/11. **L'ancienne adresse est prévenue et
  peut annuler 72 h** (`lib/adresses/annulation.ts`, promotion ET réglages) : lien parti à elle seule, une fois, sur un bouton (`/auth/adresse`). Annuler lui
  rend l'adresse, retire celles venues avec le changement, le mot de passe, les fournisseurs, les sessions et les IA. Pendant ces 72 h elle ne se détache pas.
  NON PROUVÉ : le lien suivi depuis une vraie boîte (pas de boîte d'épreuve).
- **Une session ouverte par le fournisseur d'une organisation** ne fait AUCUN geste de compte (adresse, mot de passe, 2FA, fournisseurs) et n'administre
  pas la plateforme (25/11) : l'administrateur de ce fournisseur peut en ouvrir une. `denyUnlessRecentAuth(PREUVE_COMPTE_S)`, `isPlatformAdmin`.
- **Apps ouvertes par l'organisation** (option A, parente 25/11, `lib/tenant-apps/organisation.ts`) : le CRM coché s'ouvre (tuile, IA, délégation) aux
  membres VIVANTS, lu à chaque fois : retrait, suspension ou case décochée referment. L'app garde ses droits. Academy garde sa réserve.
- **SAML et libre-service** (VER-227, 25/11, `lib/federation/{saml,sortie,depart,conclure}.ts`, cas 41) : même garde que l'OIDC et même conclusion (session bornée).
  SAML n'affirme aucune adresse (`domaines` vide, toujours), l'audience est propre à l'organisation (`/saml/<tenant>`), la réponse doit répondre à la demande du
  navigateur, l'identifiant doit durer (ni adresse, ni éphémère). Le PROPRIÉTAIRE pose son fournisseur : aucun domaine, aucun compte créé, inactif jusqu'à SON
  essai, tout changement redemande l'essai ; ce qu'un opérateur a posé ne se change pas là. Sortie vers le fournisseur : IP réellement jointe publique.
- **Fédération OIDC** (VER-227 S2, `lib/federation`) : `hub org idp poser` déclare le fournisseur ET les domaines qu'il peut affirmer (un domaine, une
  organisation ; ni public, ni le nôtre). Entrée par `/connexion/<slug>` : code, PKCE, `state`, `nonce`, `iss`, `aud` et SIGNATURE vérifiés. Clé durable :
  (fournisseur, `sub`). Compte neuf : création ouverte ou adresse pré-inscrite. Compte existant prouvé : sa personne le relie, connectée, une fois. Jamais
  prouvé : première preuve, ce qui précédait tombe (M2). Retirée : ne revient pas. Session de 24 h. Une adresse privée en clair ne vaut que pour une
  organisation MARQUÉE de test, et n'y affirme que des comptes de batterie.
- **Connexion obligatoire** (VER-261, 25/11, `lib/federation/{obligation,connexion,prouver}.ts`, cas 46) : une organisation est « libre » ou « obligatoire par son
  fournisseur ». Obligatoire = une session qui n'y est pas passée n'ouvre AUCUNE de ses portes (écrans, rebond, porte MCP, liaisons, jetons d'IA, assistant,
  échange entre apps) ; les autres organisations de la personne restent ouvertes. UNE question, `fermees()`, et la preuve (`session`, `jeton`, `personne`) est un
  paramètre obligatoire d'`espacesDe` : une porte qui l'oublie ne compile pas. Sa session passe par le fournisseur et reste la sienne (`/auth/organisation`,
  `/connexion/<alias>`) ; la preuve vit dans le jeton de session, par organisation, sur la durée réglée (30 j au plus), et ne vaut que pour CE fournisseur et un
  lien (fournisseur, `sub`) vivant. Un jeton d'IA emporte les organisations prouvées à sa remise, et vaut tant que la personne repasse tous les 30 jours.
  **Accès gardé** : `rattachement` (tombe au premier passage, pour de bon) ou `secours` (le dernier ne s'enlève pas). Obligatoire exige un fournisseur actif et un
  accès de secours ; on ne coupe pas le fournisseur tant que c'est obligatoire. Au passage en obligatoire, les sessions d'app de ceux qu'elle ferme tombent.
  **Page de connexion** : le domaine déclaré par nous (`aiguillage`) choisit la méthode, jamais l'identité ; aucun compte n'est lu (`/api/auth/methode`).
  Écran Organisation (propriétaire règle, admin regarde), `hub org connexion <tenant> voir|obligatoire|libre|domaines|exempter|secours|lever`.
  **Limite** : une session d'app suit la PERSONNE ; une app qui garde quelque chose de l'organisation fermée est donc refusée en entier au rebond, et une session
  d'app ouverte régulièrement vit sa propre durée. Un fournisseur ouvert à tous (Infomaniak) ne dit pas qui appartient à l'organisation : le lien (fournisseur,
  `sub`), posé par sa personne, le dit. La pré-inscription porte un rôle (`member`, `admin`) et `exemptee`.
- **Organisation active** : `hub_tenant_id` facultatif dans `issue-magic-link`, choisie au Hub, revérifiée au rebond.
- **Activité** : `POST /api/organisations/activite { hub_tenant_id, hub_user_id, prefixe, depuis }` (signé avec nonce, Academy seule) →
  `{ fait, premier, dernier, nombre }`. `prefixe` nomme l'app (`twenty.create_`), `depuis` ISO, 400 jours au plus. Compte les appels RÉUSSIS par la
  porte MCP, attribués à cette organisation : `espace` choisi, ou le seul espace du compte ; sinon attribué à aucun. Rien avant le 25/11/2026.
  404 `organisation_introuvable` (fermée, inconnue ou non cochée) ou `membre_introuvable`. Ouvert par organisation (`ACTIVITE_ORGANISATIONS`).

#### 5.19.7 Désigner une personne : `hub_user_id` obligatoire, l'adresse n'est qu'informative (25/11/2026)

Une adresse change (§5.19.6, « Changer d'adresse principale ») et se recycle : elle ne désigne personne. Mesuré le 25/11 : Mail cherche par l'adresse dans
`sync-member`, `remove-member` et `restore-member` ; le CRM dans `remove-member` et pour le propriétaire d'un espace ; Academy pour les inscriptions.

**Règle.** Toute route signée qui vise une personne reçoit `hub_user_id` (UUID, `users.supabase_user_id` du Hub). L'app retrouve le compte par lui SEUL. Absent
ou mal formé : `400 invalid_payload`. `email` (et `user_email`, ancien nom, accepté) ne sert qu'à créer une copie absente ou à l'affichage : jamais à
choisir un compte existant, même si `hub_user_id` est inconnu. Un compte trouvé par `hub_user_id` dont l'adresse diffère : c'est la bonne personne.

| Route | Corps | Réponses |
|---|---|---|
| `POST /api/tenants/{id}/remove-member` | `{ hub_user_id, email?, reason? }` | `200 { tenant_id, hub_user_id, removed, removed_at, ... }` ; personne inconnue ou pas membre : `200 { removed: false }`, RIEN d'autre n'est touché ; `404 tenant_not_found` |
| `POST /api/tenants/{id}/restore-member` | `{ hub_user_id, email? }` | `200 { restored }` ; inconnue : `404 user_not_in_app`, jamais de création |
| `POST /api/tenants/{id}/sync-member`, `attach-member` | `{ hub_user_id, email, email_proven, role }` | copie absente : créée et reliée ; `email` déjà portée par un compte relié à un AUTRE `hub_user_id` : `409 hub_user_conflict` ; par un compte sans lien : reliée seulement si `email_proven: true`, sinon `409` |
| `POST /api/tenants/{id}/freeze-member`, `unfreeze-member` | `{ hub_user_id, email?, reason? }` | inconnue : `404 user_not_in_app` |
| `POST /api/tenants/{id}/transfer-owner` | `{ owner_hub_user_id, email? }` | inconnue : `404 user_not_in_app` ; pas membre : `409 not_a_member` |
| `POST /api/hub/members/role` | `{ hub_tenant_id, hub_user_id, email?, role, version }` | inchangé, par `hub_user_id` |
| `POST /api/hub/users/sync` | `{ hub_user_id, email?, name?, deleted?, revoke_sessions? }` | adresse portée par un autre compte : `409 email_conflict`, RIEN d'écrit (ni nom, ni sessions), jamais une 500 ; sans champ : `200`, ne change rien ; absente : `404 user_not_in_app` |
| `POST /api/tenants/provision` | `{ tenant_id, owner_hub_user_id, owner_email, email_proven, ... }` | le propriétaire NOTÉ est `owner_hub_user_id`. Rejeu : même propriétaire et autre adresse = `200` ; autre `owner_hub_user_id` = `409 owner_mismatch`. Tant que le Hub ne l'envoie pas en tête, `metadata.hub_user_id` en tient lieu |
| `POST /api/workspaces.generateMagicLink` (Mail, clé de l'espace) | `{ hub_user_id, user_email? }` | par `hub_user_id` ; inconnue ou pas membre : refus |
| `GET /api/users/by-email` | `?hub_user_id=&email=` | `hub_user_id` d'abord ; `email` seulement s'il est absent. `role: owner` par `owner_hub_user_id` |

**Un compte sans lien** ne se relie que par `issue-magic-link` ou `sync-member` avec `email_proven`. Tant qu'il ne l'est pas, un retrait le dit en échec
(« sans lien avec le Hub »), jamais « absent », et rien ne part par l'adresse ; la suspension, qui vise un espace, le ferme quand même.

**Données existantes.** Un propriétaire ou un membre noté par l'adresse se convertit par la copie locale reliée (`adresse -> hub_user_id`), une fois. Sans lien
ou ambigu : la ligne reste et se compte, rien n'est deviné. Au 25/11 : aucune copie décalée, 5 propriétaires CRM sur 5 reconnus : la conversion est juste.

**Éprouvé quand** : un membre dont l'adresse a changé au Hub est retiré, rétabli et change de rôle ; un compte NEUF qui a repris l'ancienne adresse n'est
touché par aucun de ces gestes (vu échouer avant le correctif). Le Hub retire alors l'app de `APPS_PAR_ADRESSE` et lui envoie `hub_user_id` dans `by-email`
(`HUB_USER_ID_APPS`). Les anciens champs restent envoyés pendant la bascule.

#### 5.19.8 Une adresse libérée ressert, sans rien hériter (VER-256, 25/11/2026)

Une adresse se recycle : boîte d'entreprise réattribuée, compte supprimé puis recréé. Mesuré le 25/11 : M supprimée au Hub, un compte NEUF à la même adresse
(autre `hub_user_id`) est refusé par le CRM (`409 hub_user_conflict` à la création de son espace) : la copie de M y garde l'adresse.

**Règle.** À `POST /api/hub/users/sync { hub_user_id, deleted: true }`, l'app :
1. ferme tout ce que cette personne tient : sessions, jetons, clés créées par elle, liens non consommés ; la sort de tous ses espaces ;
2. LIBÈRE l'adresse : la copie garde son `hub_user_id` et son historique (auteur), mais ne porte plus l'adresse ; invitations en attente à cette adresse : annulées ;
3. répond `200`, rejouable.

Ensuite, la même adresse avec un AUTRE `hub_user_id` (`issue-magic-link`, `sync-member`, `provision`) : une copie NEUVE est créée. Elle n'hérite de rien : ni
espace, ni rôle, ni clé, ni brouillon, ni lien, ni historique d'un autre. `409 hub_user_conflict` reste réservé à une copie VIVANTE d'un autre `hub_user_id`.
Un compte suspendu (pas supprimé) garde son adresse. Au Hub : `oublierCompte` et la cascade ne laissent ni membre, ni pré-inscription, ni invitation.

**Éprouvé quand** le cas 42 passe : un compte neuf à l'adresse d'un compte supprimé entre partout, chez lui seulement.

### 5.20 Restauration d'un membre

Si l'admin Hub a retiré un membre par erreur :

**Endpoint Hub** `POST /api/admin/tenants/<id>/restore-member { email }`

**Comportement** : annule le soft delete `tenant_members.deleted_at = NULL`,
propage à chaque app via webhook `tenant.member_restored`, chaque app annule
son soft delete local.

CRM (Twenty) : le rattachement par `attach-member` restaure la fiche de la même personne, avec le rôle par défaut.

### 5.21 Seat overage — Soft warning 7 jours

> 🔥 Politique gravée en v1.3 par Robert : ni refus dur, ni overage automatique.
> Soft warning donne au user 7j pour décider (upgrade ou retirer un membre).

#### 5.21.1 Détection

À chaque invitation acceptée (passage `invited_at` → `joined_at`), Hub
recalcule `seats_used = count(tenant_members WHERE deleted_at IS NULL)`.

Si `seats_used > seats_total` (plan dépassé) :
- Hub crée/update `hub_app.seat_warnings { tenant_id, started_at, expires_at = started_at + 7j }`.
- Hub envoie email au owner : "⚠️ Tu as dépassé ton quota de seats. Tu as 7
  jours pour upgrader ou retirer un membre."
- L'invitation passe (ce N+1 membre est actif normalement pendant 7j).

#### 5.21.2 Comportement pendant les 7j

- Tous les members existants restent actifs (rétro-actif gentil).
- Toute **nouvelle** invitation pendant la fenêtre → 402 `seat_quota_exceeded_soft_warning`
  (l'invité supplémentaire est bloqué tant que la situation n'est pas réglée).
- Hub envoie rappel email à J+3, J+6.

#### 5.21.3 À J+7 si pas résolu

- Hub envoie email final : "❌ Quota dépassé. Les N derniers membres invités
  passent en lecture seule jusqu'à upgrade."
- Hub propage à chaque app via webhook `tenant.member_frozen { user_emails: [...] }`.
- Apps mettent ces users en mode dégradé paywall obfusqué (§5.9) côté lecture,
  402 sur écriture.
- L'owner upgrade → Hub envoie `tenant.member_unfrozen` → apps lèvent le gel.

#### 5.21.4 Default conservateur si l'app n'implémente pas le freeze

Si l'app n'a pas câblé le freeze de membres : log warning Hub, mais le
flag soft warning Hub reste actif. Le quota côté Hub bloque les nouvelles
invitations, c'est suffisant comme protection minimale.

### 5.22 Invitation cross-app workspace-level (gravé v1.4)

> 🔥 Gravé en v1.4 (2026-05-21) suite au livrable Hub P1 invitation
> 5/9 étapes (commits `d2d5b01`, `857bdb3`, `186b59a`, `e8adb50`, `dce6f78`).
> Modèle "self-service invitation" qui **complète** §5.18 (admin push) sans
> le remplacer. Détail technique : `CONTRAT-HUB-API-REF.md` §INV.

#### 5.22.1 Pourquoi un endpoint workspace-level dédié

`POST /api/tenants/<id>/sync-member` (§5.18.3) est **tenant-level** et
suffit pour Notifuse (1 tenant = 1 workspace). Mais **Prospection a N
workspaces par tenant** : l'invitation doit cibler UN workspace précis,
pas n'importe lequel.

Donc v1.4 grave un **second endpoint downstream** : `POST
/api/veridian/workspaces/<workspaceId>/attach-member`, qui ajoute un
membre à un workspace **précis** d'un tenant. Sémantique différente
de §5.18.3 :
- `sync-member` : tenant-level, ajoute au workspace **par défaut** du tenant.
- `attach-member` : workspace-level, ajoute au workspace **spécifié**.

Pour les apps mono-workspace (Notifuse), `attach-member` peut résoudre
en interne "il n'y a qu'un workspace par tenant, je l'utilise" — mais
**doit** être implémenté pour cohérence cross-app.

#### 5.22.2 Endpoint app `POST /api/veridian/workspaces/<workspaceId>/attach-member`

**Auth** : HMAC Hub (§6.1). Secret partagé `HUB_API_SECRET`.

**Préfixe `/api/veridian/`** : isolation des routes machine-to-machine
HMAC. Évite la confusion avec les routes user-session `/api/workspaces/`
de l'app. Pattern existant pour `/api/veridian/auto-login`, `/api/veridian/admin/*`.

**Body** :
```json
{
  "hub_user_id": "string (hub_app.users.id)",
  "hub_user_email": "string (canonical email)",
  "role": "owner|admin|member|viewer",
  "invitation_id": "string (hub_app.cross_app_invitations.id, audit)"
}
```

**Response 201 (création)** :
```json
{
  "attached": true,
  "already_member": false,
  "member_id": "string (id local app)",
  "workspace_id": "string (echo)",
  "role": "string (echo)",
  "login_url": "string (auto-login one-shot, TTL 60s)"
}
```

**Response 200 (idempotent)** :
```json
{
  "attached": true,
  "already_member": true,
  "member_id": "string (id local existant)",
  "workspace_id": "string (echo)",
  "role": "string (rôle EXISTANT local, JAMAIS écrasé — voir §5.22.4)",
  "login_url": "string"
}
```

**Comportement obligatoire côté app** :

1. Résolution user (cf §3.7) :
   - Match local par `hub_user_id` → use.
   - Sinon match par `email` → backfill `hub_user_id` + use.
   - Sinon crée user local (password=NULL, email_verified=false, hub_user_id filled).

2. Lookup `<app>.workspaces.id = workspaceId` :
   - Pas trouvé → 404 `workspace_not_found`.
   - Workspace soft_deleted → 410 `workspace_gone`.
   - Workspace de tenant suspendu (paywall §5.21) → 423 `workspace_suspended`.

3. Lookup `<app>.workspace_members(workspace_id, user_id)` :
   - Trouvé avec role identique → 200 `already_member=true`.
   - Trouvé avec role différent → **JAMAIS** écraser (§5.22.4).
     Retourne 200 `already_member=true` avec le `role` LOCAL (pas celui demandé).
     Log info "role conflict ignored: local=X requested=Y".
   - Pas trouvé → INSERT row + 201.

4. Audit obligatoire :
   ```sql
   INSERT INTO audit_log (
     tenant_id, actor_type, action, target_type, target_id, metadata
   ) VALUES (
     $tenant_id, 'hub', 'workspace.member.attached_via_hub',
     'user', $user_id,
     '{"hub_user_id":"...","invitation_id":"...","role":"...","already_member":...}'
   );
   ```

5. Génération du `login_url` :
   - Magic link locale (TTL 60s) ou auto_login_url (TTL 60s).
   - Réutilise le mécanisme existant des `auto-login` Hub→app.
   - Si pas implémentable rapidement : retourne `null` + Hub fallback sur
     redirect bas-niveau vers `<app>.app.veridian.site` + flow login normal.

**Codes erreur** :

| Code | Status | Sens |
|---|---|---|
| `unauthorized` | 401 | HMAC invalide ou drift > 5min |
| `invalid_body` | 400 | Zod fail (champ manquant, role invalide) |
| `workspace_not_found` | 404 | workspaceId inconnu (renvoyé après HMAC OK) |
| `workspace_gone` | 410 | workspace soft_deleted |
| `workspace_suspended` | 423 | Tenant suspendu pour billing |
| `internal_error` | 500 | Erreur DB |

#### 5.22.3 Idempotence & sécurité

- **Idempotent** : 2 appels identiques → même résultat. Pas d'`Idempotency-Key`
  obligatoire ici (la pair `(workspace_id, hub_user_id)` est la clé idempotente naturelle).
- **Rate limit recommandé** : 60/min/IP côté app (défense en profondeur après HMAC).
- **Pas de log du body** en clair (peut contenir email).
- **Pas de leak** : `workspace_not_found` ne doit être renvoyé qu'après HMAC OK.

#### 5.22.4 Pourquoi on n'écrase JAMAIS un rôle existant

Si alice est déjà `admin` du workspace W1 (élevée localement par l'owner
Prospection via UI), et que Bob l'invite à nouveau via Hub avec `role=member` :
- v1.3 disait "UPDATE" (downgrade) → **dangereux**, casse la décision admin local.
- **v1.4 grave** : on garde le rôle local, on retourne `already_member=true`,
  on log info. Hub a la vue Hub-level via webhook §5.18.4 mais ne pilote pas.

L'admin Prospection garde le contrôle souverain sur ses rôles internes
(viewer, visibility_scope, etc.). Cf §5.18.4 : Hub non-autoritatif.

#### 5.22.5 Articulation avec §5.18 (clarifié v1.5)

> Cf §5.18.2 [DÉPRÉCIÉ] : le flow admin invite-member est **fusionné** avec
> §5.22 P1 invitation. Plus de doublon.

**Endpoints membre actifs cross-app au 2026-05-21 (v1.5)** :

| Niveau | Endpoint | Direction | Auth | Cas d'usage |
|---|---|---|---|---|
| **Workspace** | `POST /api/veridian/workspaces/<id>/attach-member` (§5.22.2) | Hub → app | HMAC | **Voie normale** : appelé par Hub depuis `accept` invitation P1. Cible un workspace précis. |
| **Tenant** | `POST /api/tenants/<id>/sync-member` (§5.18.3) | Hub → app | HMAC | **Voie admin/migration** : appelé par script admin Hub (provisioning batch, backfill migration douce). Ajoute au workspace par défaut. |
| **Webhook** | `tenant.member_role_changed` (§5.18.4) | app → Hub | Bearer webhook token | App notifie Hub d'un changement de rôle local (audit only, Hub non-autoritatif). |

**Règles de choix** :

- Invitation user-side (UI `/dashboard/team`) → P1 §5.22 → `attach-member` workspace-level.
- Admin Hub support (rare, pour réparer un cas pathologique) → script qui
  insère directement dans `cross_app_invitations` + envoie magic link, OU
  appel direct `sync-member` HMAC vers l'app si on veut bypasser l'email.
- Migration douce v1.x (backfill rétroactif) → script qui boucle sur les
  users existants et appelle `sync-member` (cf §8.8).

**Mono-workspace vs multi-workspace** :

- Notifuse (1 workspace = 1 tenant) : `attach-member` et `sync-member`
  résolvent vers le même row `user_workspaces`. Idempotents l'un par
  rapport à l'autre.
- Prospection (N workspaces par tenant) : `attach-member` ajoute au workspace
  cible précis. `sync-member` ajoute au workspace par défaut (premier
  créé `ORDER BY created_at ASC LIMIT 1`).

#### 5.22.6 Endpoints Hub-side (livré 2026-05-21, ref technique en API-REF §INV)

| Endpoint Hub | Auth | État | Rôle |
|---|---|---|---|
| `POST /api/invitations/create` | HMAC m2m (apps) ou session user | ✅ livré 2026-05-21 (`857bdb3`) | App ou user crée invitation. Body : `invitee_email, target_app, target_workspace_id, target_role, message`. |
| `GET /api/invitations/[token]/verify` | public | ✅ livré (`186b59a`) | UI `/invite/[token]` interroge avant accept. État valid/expired/already_accepted/not_found. Pas de leak invitee_email. |
| `POST /api/invitations/[token]/accept` | session Hub user | ✅ étape 4a (`e8adb50`) — phase 4b en attente apps | Accept par user loggué Hub. Transaction atomique. Aujourd'hui : 202 + `downstream_call: "pending"`. Une fois §5.22.2 livré côté apps : appelle `attach-member`, bascule en 200 + `downstream_call: "completed"`. |
| `POST /api/invitations/revoke/[id]` | session Hub inviter | ✅ livré (`dce6f78`) | Inviter révoque invitation pending. Soft expire pour audit. |

**État cross-app au 2026-05-21** :
- Hub : 5/9 étapes livrées. UI `/invite/[token]` partielle. Email MJML TODO.
- Notifuse : §5.22.2 `attach-member` ❌ — ticket `2026-05-21-hub-attach-member-endpoint.md`.
- Prospection : §5.22.2 `attach-member` ❌ — ticket `2026-05-21-hub-attach-member-endpoint.md`.

---

### 5.23 Administrateur de plateforme dans l'espace d'un client (VER-263, 26/11)

Robert, 25/11 : « tout faire comme propriétaire et me faire virer par ce dernier ». Le Hub désigne ses administrateurs de plateforme par `hub_user_id`
(`PLATFORM_ADMINS`). Chaque app qui a des rôles les pose **admin** dans l'espace de chaque client : tous les droits d'un propriétaire, sauf supprimer l'espace,
transférer la propriété, retirer ou modifier un propriétaire. **Jamais propriétaire.**

**Route de l'app** (HMAC §6.1, la même pour toutes) :

```
POST /api/hub/workspace-admins  {workspace_id, hub_user_id, action: "grant"|"revoke", actor_hub_user_id, reason, reinstate: false}
GET  /api/hub/workspace-admins?workspace_id=X   →  {members: [{hub_user_id, role, admin_granted, admin_withdrawn}]}
```

- Jamais d'adresse, rien n'est créé : la personne doit être membre de l'espace. `actor_hub_user_id` : l'administrateur connecté, ou `cle:ADMIN_SECRET`
  (outil `hub`). Refus : 404 `user_not_in_app` | `not_a_member` | `tenant_not_found` ; 409 `admin_withdrawn` | `is_owner`.
- **Retrait par le client** : l'app le garde, et tout chemin de synchronisation (sync-member, poussée d'organisation, attach-member, nouveau `grant`) rend
  409 `admin_withdrawn`. Seul `reinstate: true`, geste humain explicite, le remet ; **le Hub ne l'envoie jamais.**
- **Côté Hub** (`lib/apps/admins-plateforme.ts`) : relire ; `grant` ; relire, « admin » ne se dit que relu. Le Hub n'ajoute personne chez une app (un seul
  écrivain des membres, jamais de `sync-member`) : pas membre de l'espace = `pas_membre`, à faire entrer par l'organisation ou une invitation, puis rejouer. Appelé à l'ouverture d'un client (`POST /api/admin/tenants/{id}/ouvrir`,
  donc `nouveau-client`) et par `POST /api/admin/tenants/{id}/admins-plateforme` (`hub admin-partout`). Audit `admin.tenant.admins_plateforme`.
- **Apps** : SERVI chez les cinq : Mail (26/11, fiche Mail 95), puis le 27/11 Academy (a244873), Analytics (5ff5e08d8), Prospection (ad3516b) et
  CRM (v61, Admin natif, 409 `last_admin` en plus) : le Hub envoie le tenant Hub comme `workspace_id` (Mail : son espace). Toutes dans `APPS_ADMIN`. `ouvrir` désigne dès qu'une app de la liste est ouverte.

### 5.24 Fils de l'assistant « Mon IA » rangés dans l'app (VER-203, 26/11)

La fenêtre de l'assistant (`/ia/chat`, servie par le Hub et insérée dans l'app) ne garde aucun message : chaque fil vit **dans la base de
l'app hôte** (Robert, 22/11). Le Hub lit et écrit le fil par deux routes que l'app sert. Servies : Academy. À servir : Prospection, Mail, Analytics.
Le CRM n'en est pas (chat natif, fils rangés par lui, `/api/ia/v1`). Code Hub : `lib/ia/fils.ts`, appelé par `app/api/ia/fil` et `app/api/ia/chat`.

- **Signature** : la signature du Hub (§6.1.1, v2 dès que l'app est dans `HMAC_V2_APPS` : méthode, chemin, query, empreinte du corps, usage
  unique). L'app refuse tout appel non signé (401), et toute origine navigateur : ces routes ne sont appelées que par le Hub, serveur à serveur.
- **`GET <APP>/api/hub/ia/fils/:session?hub_user_id=&tenant_id=`** : `200 { messages: UIMessage[] }` si le fil existe pour CE triplet
  (session, `hub_user_id`, `tenant_id`), `404` sinon. `session` est l'identifiant de session du Hub (UUID). `tenant_id` est l'organisation du
  Hub (jamais l'identifiant d'espace de l'app). Un fil d'une autre personne ou d'une autre organisation rend `404`, comme un fil absent (pas de `403` : on ne dit pas qu'il existe).
- **`PUT <APP>/api/hub/ia/fils/:session`** corps `{ hub_user_id, tenant_id, messages: UIMessage[] }` : remplace le fil entier, crée s'il manque.
  `200 {}`. Un `PUT` sur une session déjà rangée pour un autre triplet rend `409 fil_autre_auteur`, sans rien écrire.
  Le Hub envoie le fil complet après chaque tour (`onEnd`) ; un échec n'interrompt pas la réponse, il est journalisé (`[ia][fil]`).
- **`UIMessage`** : le format du SDK `ai` (v5, `{ id, role, parts[], metadata? }`), stocké tel quel (JSON). L'app ne l'interprète pas, sauf pour
  l'afficher si elle le souhaite. Borne : 1 Mo par fil (`413` au-delà), 200 messages au plus (le Hub ne coupe pas, l'app refuse).
- **Données** : le fil est une donnée de l'organisation et de la personne. Il suit leur sort (suppression de l'organisation : fils supprimés ; retrait
  d'un membre : ses fils dans cette organisation supprimés). Jamais de clé d'IA dans un fil : le Hub ne l'y met pas, l'app n'en attend pas.
- **Épreuve côté app** (attendue avant qu'elle soit déclarée servie) : non signé → 401 ; rejeu v2 → 401 ; fil d'un autre `hub_user_id` → 404 ;
  `PUT` puis `GET` du même triplet → mêmes messages ; corps de plus de 1 Mo → 413. Côté Hub, `__tests__/lib/ia/fils.test.ts`.

#### 5.24.1 Quand l'app montre la fenêtre (parente, 26/11)

Une fenêtre qui refuserait chaque question ne s'affiche jamais. La fenêtre ne répond qu'avec un moteur branché au compte (sa clé, ou
l'abonnement ouvert dans cet espace) ; le connecteur, lui, ne la fait pas répondre : il sert l'IA de la personne depuis son propre écran
(Claude, ChatGPT…), dans toutes ses apps. Avant d'afficher le bouton ou le cadre « Mon IA », l'app demande donc l'état au Hub.

- **Route** : `POST {HUB}/api/ia/etat`, corps `{ hub_user_id, tenant_id }` (organisation du Hub), signée comme `/api/organisations/lire`
  (`X-Veridian-App`, `X-Veridian-Timestamp` en ms, `X-Veridian-Nonce` à usage unique, `X-Veridian-Hub-Signature` = HMAC-SHA256 hex du
  secret de l'app sur `ts.nonce.corps`). POST et non GET : la signature porte sur le corps. Apps admises : Academy, Mail, Prospection,
  Analytics (le CRM a son chat natif). Serveur à serveur seulement ; jamais en cache côté Hub (`no-store`).
- **Réponse** : `200 { etat }`, avec `etat` ∈ `prete | sans_moteur | eteinte`. `404 espace_inconnu` : la personne n'est pas de cette
  organisation (ou elle est supprimée). `400`, `401` (signature, nonce rejoué, horodatage), `429` (600 par minute et par app, `Retry-After`).
- **Règle d'affichage** (chaque app) :
  - `prete` : l'app montre « Mon IA » et insère le cadre `{HUB}/ia/chat?app=<app>&tenant=<tenant_id>`.
  - `sans_moteur` : **jamais le cadre**. L'app montre à la place une carte « Relier mon IA » : « Votre IA travaille dans vos apps Veridian
    depuis son propre écran (Claude, ChatGPT, Mistral…) : reliez-la une fois, sans clé. », bouton vers `{HUB}/dashboard/ia` (nouvel onglet).
    Jamais de champ ni de mot « clé » proposé (règle de Robert du 25/11).
  - `eteinte` : ni cadre ni carte (la personne l'a éteint pour cette app ; elle le rallume au Hub).
  - Hub injoignable, `5xx` ou réponse illisible : ni cadre ni carte, l'app se tait (on n'affiche pas une fenêtre qui pourrait refuser).
  - L'état peut être gardé 60 s au plus par l'app pour une même personne et organisation.
- **Marques communes** (celles d'Analytics, 26/11 ; la batterie du Hub les lit, cas 56) : un élément `[data-mon-ia="prete"|"sans_moteur"]`
  sur toute page connectée avec une organisation active (absent sur `/login`, en mode intégré, et pour tout autre état) ; `prete` :
  bouton `Mon IA`, dont le clic ouvre un `role=dialog` nommé « Mon IA » et n'insère le cadre qu'à ce moment ; `sans_moteur` : bouton
  `Relier mon IA`, dont le clic ouvre `[data-carte="relier-mon-ia"]` avec le lien `Relier mon IA` (`href="{HUB}/dashboard/ia"`,
  `target="_blank"`), sans aucun cadre ni avant ni après le clic. Les libellés ci-dessus sont ceux de l'interface française et se
  traduisent dans les autres langues ; les marques `data-*`, `role=dialog` et la cible du lien sont fixes (Mail, 27/11).
- **Contenu de la carte sans moteur** (parente, 27/11, sur la reco de Mail) : l'installation en un clic, un bouton par assistant, lus
  dans `GET {HUB}/api/mcp/liens-installation?app=<app>` (public, sans donnée personnelle, CORS ouvert, cache 5 min ; détail dans
  `docs/CONTRAT-MCP.md`) : `assistants[]` donne `libelle`, `installation` (le lien) et `etape` (à afficher quand elle n'est pas nulle,
  ChatGPT). Puis l'adresse MCP à copier (`url`), la commande Claude Code (`claudeCode`), et le lien vers `{HUB}/dashboard/ia`.
  Les liens ne sont jamais recopiés en dur : l'app les lit chez le Hub (gardés 5 min au plus). Lecture impossible : la carte garde
  le texte et le lien vers le Hub, sans boutons. La révocation et la liste des IA reliées restent au Hub (`/dashboard/ia`), jamais dans l'app.
  La fenêtre « Brancher mon IA » de Mail se fond dans cette carte. Preuve finale par app : capture de la carte sans moteur, en français.
- **Un seul point d'entrée IA par app** (parente, 27/11) : une seule marque `[data-mon-ia]` par page, et hors d'elle aucun lien ni cadre
  vers `{HUB}/dashboard/ia` ou `{HUB}/ia/chat` (un bouton « Brancher mon IA » à côté est un doublon). Cas 56, épreuve `double-entree`.
- **La fenêtre elle-même** suit la même règle (`lib/ia/etat-fenetre.ts`, une seule source) : ouverte sans moteur, elle ne montre aucune
  saisie, seulement le renvoi « Relier mon IA » (`data-refus="sans_moteur"`) ; éteinte, le lien « Rallumer ».
- **Épreuve côté app** (avant de dire « servi ») : un compte sans moteur voit la carte et jamais le cadre ; le même compte, une clé branchée,
  voit le cadre qui répond ; un affichage forcé sans moteur (sabotage du test) doit faire échouer le cas. Côté Hub :
  `__tests__/api/ia/etat.test.ts`, `__tests__/lib/ia/etat-fenetre.test.ts`.

#### 5.24.2 « Connecter Claude » : le seul point d'entrée IA d'une app (Robert, 29/11, VER-278)

Robert, 29/11 (vérifié par la parente) : « quand y'a des features ia il faut dire connecter claude. par contre anthropic est claire je peux utilise claude dans mon saas avec l'abo de mes user si je touche pas au harnais et si c'est le user qui est a l'initiative et pas l'app »

1. **Un seul bouton par app**, libellé exact **« Connecter Claude »**, portant `data-veridian-ia="connecter-claude"` (marque
   fixe, lue par la batterie ; elle ne déclenche rien au Hub). Quand un moteur répond déjà, le bouton peut redevenir « Mon IA ».
   Les marques existantes de l'app (ex. `data-mon-ia` de Prospection) restent.
2. **Il ouvre le parcours du Hub**, jamais un parcours local :
   `<hub>/dashboard/ia?connecter=claude&app=<app>&retour=<url encodée>`. `app` ∈ apps déclarées (`crm`, `prospection`,
   `academy`, `analytics`, `notifuse`). `retour` n'est suivi que vers l'origine d'une app déclarée (même règle que `next` du
   rebond), sinon ignoré. Le Hub y crée l'atelier du tenant **au clic de l'utilisateur sur la page** (jamais au simple
   chargement), puis enchaîne sur la connexion de son abonnement (page d'Anthropic, code collé). L'app ne crée jamais d'atelier.
3. **La clé d'API, en option repliée** : un lien dans un `<details>` replié, libellé « Utiliser une clé d'API à la place »,
   vers `<hub>/dashboard/ia?cle=1&app=<app>&retour=<url encodée>`. Aucun champ de clé ni mot « clé » dans l'app hors de ce
   lien (règle de Robert du 25/11).
4. **Initiative de l'utilisateur** : chaque appel au moteur abonnement naît d'une action de l'utilisateur. L'app le déclare
   dans son assertion d'identité signée (champ `initiative` : `"utilisateur"` pour un chat, un bouton IA ou un workflow lancé à
   la main ; `"automatique"` pour un déclencheur sur fiche, un planning ou un webhook). Avec le moteur abonnement, le Hub refuse
   `"automatique"` ET un champ absent : `403 initiative_utilisateur_requise`, « Cette action automatique demande une clé
   d'API. ». Avec une clé d'API, les deux passent. L'assertion est à usage unique (jti) et vit 60 s.

### 5.25 Activité Mail par lots vers le CRM (Mail → Hub → CRM, Robert 26/11 ; validé par Mail le 26/11)

Chaque fiche CRM reçoit un dossier « Mail » : une ligne par message (envoyé, remis, ouvert, cliqué, rejeté, désinscrit, reçu), **jamais le corps**.
Mail envoie l'activité au Hub par lots, le Hub la relaie au CRM. À servir côté Hub (route ci-dessous) ; côté Mail, outbox après la revérification DKIM.

- **Route** : `POST {HUB}/api/evenements/notifuse/lot`, corps JSON, signée comme le canal d'événements existant (`/api/evenements/notifuse`) :
  Standard Webhooks (`webhook-id`, `webhook-timestamp`, `webhook-signature`), secret **propre à l'espace**, posé par le Hub à l'abonnement
  (`abonnerParDefaut`), `webhook-id` = `lot_id`. Un secret fuité ne touche qu'un espace ; sa rotation existe déjà.
- **Corps** : `{ workspace_id, lot_id (UUID, rejouable), evenements: [...] }`. Le Hub retrouve l'organisation par l'abonnement de l'espace ;
  un `hub_tenant_id` envoyé et différent rend `409 tenant_incoherent`, rien n'est traité.
- **Un événement** : `{ event, occurred_at (RFC 3339), rfc_message_id, thread_id, recipient_email, from_email, from_name, subject, nature, list_id?,
  automation_id?, broadcast_id?, bounce_type? (hard|soft), host? }`.
  `event` ∈ `message.sent|delivered|opened|clicked|bounced|unsubscribed|received` ; `nature` ∈ `campaign|sequence|transactional|reply_human|reply_auto|bounce`.
  `host` (clic seulement) : l'hôte du lien, **jamais l'URL** (ses paramètres peuvent porter des jetons). `subject` tronqué à 200 caractères.
- **Bornes** : 200 événements et 1 Mo par lot (`413` au-delà). `occurred_at` de plus de 7 jours, ou de plus de 5 min dans le futur : événement ignoré, compté.
- **Idempotence** : `(workspace_id, rfc_message_id, event)` ; un doublon est accepté sans effet. Le Hub relaie `rfc_message_id` sous une
  seule forme dans les deux canaux (lot et réponse humaine) : sans chevrons, en minuscules (`normaliserRfc`), pour que le CRM ne range
  qu'une ligne par message quel que soit l'ordre d'arrivée (Liaisons 0.7.7, 27/11). Plusieurs ouvertures ou clics d'un message ne font
  qu'une ligne (la première) ; Mail dédoublonne aussi en amont.
- **Réponses** : `200 { acceptes, doublons, ignores: [{ index, raison }] }`. `400` (lot illisible), `409`, `413` : refus définitif du lot entier,
  Mail l'abandonne en le journalisant, sans rejeu. `401` : signature refusée, Mail alerte puis rejoue après resynchronisation de l'abonnement.
  `429` et `5xx` : rejeu avec attente croissante, `Retry-After` respecté.
- **Relais au CRM** (parente, 26/11) : seuls les destinataires qui **existent déjà** dans l'espace CRM de l'organisation reçoivent une ligne (correspondance
  d'adresse) ; seule une réponse humaine (`nature = reply_human`) crée une personne, comme le relais actuel des réponses (VER-247). La liaison
  `notifuse>crm` doit être allumée (sinon : accepté au Hub, rien relayé, compté).
- **Données** : `recipient_email` ne sert qu'à retrouver la personne ; le Hub ne le journalise pas. Le canal `message.received` actuel reste
  en parallèle jusqu'à la bascule.
- **Outil CRM `app_evenements_mail`** (à exposer par le CRM, parente 26/11) : appelé par le Hub avec le même jeton que `app_reponse_humaine`
  (sujet `integration:<tenant>`, `act` `app:notifuse`, portée **`crm:mail.ecrire`**, 120 s, `jti` à usage unique), en-tête `Idempotency-Key` = `lot_id`.
  Arguments : `{ workspace_id, evenements: [{ rfc_message_id, event, occurred_at, thread_id, recipient_email, from_email, from_name, subject, nature,
  list_id?, automation_id?, broadcast_id?, bounce_type?, host? }] }` (au plus 200, ce que le Hub a retenu du lot). Le CRM range **une ligne par
  `rfc_message_id`** dans le dossier « Mail » de la personne dont l'adresse est `recipient_email`, à part de la synchro Gmail native ; le statut
  avance (`sent` < `delivered` < `opened` < `clicked`, `bounced` et `unsubscribed` l'emportent), jamais ne recule. Une adresse absente de l'espace :
  ignorée, **aucune personne créée** (une campagne ne crée jamais de fiche). Réponse : `{ ok: true, lignes: { creees, avancees, ignorees } }`.
- **Expéditeur et contact** (27/11) : dans un lot, l'expéditeur est `from_email` et le contact `recipient_email` ; dans le canal
  `message.received`, l'expéditeur est `data.from` et le contact `data.email`. L'identité d'une fiche créée est toujours l'expéditeur.
  `message.sent` porte `subject` (sinon la ligne du CRM reste sans objet).
- **Nom de l'expéditeur d'une réponse** (VER-247) : `message.received` porte `from_name` ; le Hub le passe à `app_reponse_humaine` sous `nom`
  (nettoyé, 200 caractères, jamais une adresse), seulement s'il est présent. Côté Hub servi dès son déploiement ; côté Mail, à émettre ; côté CRM,
  `nom` doit être accepté (argument facultatif).
- **Épreuves** (avant de dire « servi ») : signature d'un autre espace → 401 ; même lot rejoué → 200, tout en `doublons` ; 201 événements → 413 ;
  `hub_tenant_id` faux → 409 ; destinataire absent du CRM → ignoré, aucune personne créée ; `reply_human` → personne créée. Preuve en prod : un envoi
  réel suivi d'une ouverture, lus dans la fiche CRM (cas de batterie).

### 5.26 Visites d'un contact connu par lots vers le CRM (Analytics → Hub → CRM, parente 27/11)

Analytics n'envoie que les visites d'un **contact connu**, agrégées de son côté : **une ligne par visiteur identifié et par session** (pages vues,
chemins, durée, début et fin). **Jamais d'IP, jamais d'empreinte de navigateur**, jamais d'événement d'un visiteur anonyme. Le Hub porte le lot au
CRM, dans la fiche du contact. Paire `analytics>crm#visite` (nature `evenement`, à sens unique : aucune paire inverse, donc aucune boucle).
Allumée par défaut pour les organisations nées après le 26/11 (`NEUVE_DEPUIS`), comme Mail vers CRM ; pour les plus anciennes, le clic du
propriétaire est requis. Le CRM doit avoir la portée `crm:visite.ecrire`.

- **Route** : `POST {HUB}/api/evenements/analytics/lot`, corps JSON. **Signature de l'app** (`verifierAppel`, comme Academy §VER-252) :
  en-têtes `x-veridian-app: analytics`, `x-veridian-timestamp` (millisecondes Unix, 13 chiffres, fenêtre de 5 min),
  `x-veridian-nonce` (16 à 128 caractères `[A-Za-z0-9_-]`, **à usage unique**), `x-veridian-hub-signature` (HMAC-SHA256 hexadécimal, 64 caractères,
  du secret de l'app `ANALYTICS_HUB_API_SECRET` sur la chaîne `${timestamp}.${nonce}.${corps brut}`). Le corps signé est celui qui part, octet pour octet.
- **Corps** : `{ "hub_tenant_id": "<uuid de l'organisation>", "lot_id": "<uuid, rejouable>", "visites": [ <visite>, ... ] }`.
  Aucun autre champ de premier niveau (sinon `400`).
- **Une visite** (forme stricte, un champ de plus fait ignorer la visite, raison `invalide`) :
  `{ "session_id": "<[A-Za-z0-9_.:-], 8 à 128 caractères, opaque, unique par session>", "contact_email": "<adresse du contact, 254 max>",
  "debut": "<RFC 3339>", "fin": "<RFC 3339, pas avant debut>", "duree_s": <entier 0 à 86400>, "pages_vues": <entier 1 à 10000>,
  "chemins": [ "/chemin", ... ] }`. `chemins` : 1 à 100 entrées, chacune commençant par `/`, 2048 caractères au plus à l'envoi ; le Hub retire
  tout ce qui suit `?` ou `#` et tronque à 300. Une entrée qui ne commence pas par `/` ignore la visite (raison `chemin_invalide`).
- **Bornes** : 200 visites et 1 Mo par lot (`413` au-delà, avant tout traitement). `debut` plus vieux que 7 jours : `trop_ancien` ; `fin` de plus de
  5 min dans le futur : `futur` ; `fin` avant `debut` : `date_invalide` ; adresse invalide : `email_invalide`. Ignorées, comptées, jamais relayées.
- **Plafond** : 60 lots par minute et par organisation ; au-delà, `429 rate_limited` avec `Retry-After: 60`.
- **Idempotence** : par `session_id`, dans l'organisation (le Hub ne garde qu'une empreinte SHA-256 de `visite:<organisation>:<session_id>`, 30 jours).
  Une session déjà reçue, ou répétée dans le même lot, est un doublon : acceptée, sans effet. Une session se transmet **une fois**, complète, à la fin de la
  session ; un renvoi ne l'enrichit pas.
- **Réponses** :
  - `200 { "acceptes": n, "doublons": n, "ignores": [ { "index": i, "raison": "..." } ], "crm": { "creees", "avancees", "ignorees", "raisons_ignorees"? } }`
    (`crm` absent quand rien n'est relayé). Un lot refusé pour l'organisation rend `200 { "acceptes": 0, "doublons": 0, "ignores": [], "raison": ... }`,
    `raison` ∈ `organisation_inactive` (inconnue, suspendue, supprimée), `evenements_fermes` (interrupteur serveur), `paire_eteinte` (non consentie ou coupée).
  - `400 { "error": "invalid_request" }` (corps illisible, forme du lot fausse), `401 { "error": "invalid_signature" | "timestamp_expired" | "nonce_replayed" }`
    (refus définitif du lot, Analytics ne rejoue pas un nonce : elle en signe un neuf), `413` (`too_large` ou `too_many_events`).
  - `429` (`rate_limited`, `crm_rate_limited`) et `503` (`crm_injoignable`, `crm_*`, `en_cours`, `reservation_echec`) : rejeu avec attente croissante,
    `Retry-After` respecté, **ligne libérée** : le rejeu relaie. Jamais de 502 (Cloudflare le remplace).
- **Relais au CRM** : outil MCP `app_evenements_visite` (jeton d'intégration `integration:<organisation>`, `act` `app:analytics`, portée
  **`crm:visite.ecrire`**, 120 s, `jti` à usage unique), en-tête `Idempotency-Key` = `lot_id`. Arguments :
  `{ "kind": "visite", "visites": [ { "session_id", "contact_email", "debut", "fin", "duree_s", "pages_vues", "chemins" } ] }`
  (les visites retenues, au plus 200). **Le CRM** : range **une ligne par `session_id`** dans le dossier « Visites » de la personne dont l'adresse
  est `contact_email` ; **un contact absent du CRM : ligne ignorée et comptée (raison `contact_inconnu`), aucune personne créée** ; le statut
  n'avance jamais. Réponse : `{ "ok": true, "lignes": { "creees", "avancees", "ignorees" }, "ignorees": [ { "raison" } ] }`.
- **Données** : le journal du Hub ne porte que les comptes (`evenement.visites` : reçues, relayées, doublons, ignorées par raison, lignes du CRM,
  jeton). Ni adresse, ni chemin, ni identifiant de session. Aucune copie de la visite au Hub : seule l'empreinte de la session est gardée, pour
  dédoublonner.
- **Activation côté job** : `DELEGATION_EVENEMENTS` doit contenir `analytics>crm#visite` (sinon `evenements_fermes`). Servi le 27/11 pour l'organisation
  de Robert (`@359b76d5…`) et les organisations d'essai (`@test`) seulement, comme Mail vers CRM ; l'ouverture à toutes est une décision à part. Les organisations qui n'ont
  pas coché la liaison ne reçoivent rien ; les neuves la reçoivent d'office si Analytics et le CRM sont ouverts.
- **Épreuves** (avant de dire « servi ») : signature d'un autre secret → 401 ; nonce rejoué → 401 ; `hub_tenant_id` inconnu → `organisation_inactive` ;
  organisation ancienne sans consentement → `paire_eteinte` ; neuve → relayée ; même lot rejoué → doublons ; contact absent du CRM → ignoré, personne
  non créée ; 61e lot dans la minute → 429. Preuve en prod : une visite réelle d'un contact connu lue dans sa fiche CRM (cas de batterie).

## 6. Authentification — 3 patterns

### 6.1 Pattern A — HMAC Hub (machine-to-machine)

Pour tout endpoint Hub → app sous identité Hub (provision, update-plan,
suspend, resume, attach-owner, health, delete).

**Headers** :
```
X-Veridian-Timestamp: <unix_ms>
X-Veridian-Hub-Signature: <hex(hmac_sha256(secret, "{timestamp}.{raw_body}"))>
Content-Type: application/json
```

**Vérification côté app** :
1. Reject si `|now - timestamp| > 5min` (anti-replay)
2. Recompute `hmac_sha256(HUB_API_SECRET, timestamp + "." + raw_body)`
3. Compare en **temps constant** (`crypto.timingSafeEqual` en Node,
   `hmac.Equal` en Go, équivalent dans tout autre langage)

Le secret `HUB_API_SECRET` est généré au provisioning de l'app et stocké :
- Côté Hub : `~/credentials/.all-creds.env` + ENV var `<APP>_HUB_API_SECRET`
- Côté app : `.env` + ENV var `HUB_API_SECRET`

**Rotation** : tous les 6 mois. Procédure de bascule via variable `HUB_API_SECRET_NEXT`
acceptée en parallèle pendant 24h. Coordonné par l'agent Hub.

#### 6.1.1 Signature v2 (VER-264, 26/11) : la seule à viser

La v1 ci-dessus ne lie ni la méthode, ni le chemin, ni la query, et une signature se rejoue 5 min : captée sur un GET, elle vaut pour un
DELETE d'un autre tenant ; un corps `{"reason":…}` vaut pour une autre route. **La v2 la remplace.**

```
X-Veridian-Sig-Version: 2
X-Veridian-Timestamp: <unix_ms>
X-Veridian-Hub-Signature: hex(hmac_sha256(secret,
    timestamp + "\n" + MÉTHODE_EN_MAJUSCULES + "\n" + chemin_encodé + "\n" + query_brute_sans_? + "\n" + hex(sha256(corps_brut))))
```

- `chemin_encodé` et `query_brute` : exactement ce qui part sur le fil (Go : `r.URL.EscapedPath()` et `r.URL.RawQuery` ; Node :
  `new URL(url).pathname` et `search` sans le `?`). Corps vide : `sha256("")`.
- **Usage unique** (c'est le « nonce ») : l'app garde les signatures v2 servies sur 2 × la fenêtre de 5 min et refuse un rejeu
  (`401 Signature already used`). Côté Hub, chaque envoi ET chaque réessai est resigné avec un timestamp neuf.
- Vérification en temps constant, fenêtre de 5 min comme en v1.
- **Bascule par app** : l'app accepte v1 ET v2 ; le Hub signe en v2 pour les apps de `HMAC_V2_APPS` (`lib/hmac/signature-hub.ts`, seul
  signataire du Hub) une fois la vérification de l'app servie ET mesurée (v2 200, rejeu 401, autre query 401, v1 200) ; après une journée
  sans appel v1 du Hub dans ses journaux, l'app refuse la v1 (Mail : `VERIDIAN_HMAC_REQUIRE_V2=true`).
- **État au 26/11** : le Hub signe en v2 vers Mail (bd3e66dc), Academy (1e707d7, qui refuse la v1 depuis 12a92cf), Analytics (692c968)
  Prospection (283c169) et CRM (v54), mesurées en prod (v2 200, rejeu 401, autre route 401). Toutes les apps reçoivent la v2. Référence de vérification : `notifuse-veridian/internal/http/middleware/veridian_hmac.go` (`veridianHubMACv2`).

### 6.2 Pattern B — Bearer api_key tenant (Hub user-to-app)

Pour `generateMagicLink` uniquement. Le Hub a stocké l'`api_key` reçue au
provisioning et la présente lors de la génération de magic links pour ce tenant.

**Headers** :
```
Authorization: Bearer <tenant_api_key>
Content-Type: application/json
```

**Scoping** : 1 api_key = 1 workspace. Jamais de partage.

### 6.3 Pattern C — Bearer Hub webhook token (app → Hub)

Pour les webhooks app → Hub. Token statique unique par app.

**Headers (app → Hub)** :
```
Authorization: Bearer <HUB_WEBHOOK_TOKEN_<APP>>
Content-Type: application/json
```

Stocké :
- Côté app : `.env` ENV var `HUB_WEBHOOK_TOKEN`
- Côté Hub : ENV var `<APP>_WEBHOOK_TOKEN`

### 6.4 Ce qu'on NE fait pas

- **Pas d'OAuth** entre Hub et apps. Trop lourd pour un usage machine-to-machine
  contrôlé.
- **Pas de JWT signé entre apps**. Le HMAC suffit, plus simple à rotater.
- **Pas de password user partagé**. Le Hub bcrypt côté lui, les apps font magic
  link only. Cf §1.

### 6.5 Convention env vars staging/prod

> 🔥 Gravé en v1.1 suite au bug staging Hub↔Notifuse découvert le 2026-05-18
> (`NOTIFUSE_HUB_API_SECRET` factice côté Hub vs vrai secret côté Notifuse).
>
> ⚠️ Dette restante au 2026-05-19 : le secret `NOTIFUSE_HUB_API_SECRET_STAGING`
> n'est PAS dans les GitHub Secrets du repo `veridian-hub`. Quand la CI
> staging redéploie, elle écrit le `.env` staging avec le fallback compose
> `staging-secret` au lieu du vrai secret HMAC. Effet : appel HMAC Hub→Notifuse
> staging cassé (le hub `/api/tenants/start` retourne `Invalid signature` 401
> de Notifuse). À fixer en ajoutant le secret dans GitHub Settings → Secrets
> and variables → Actions → Repository secrets. Tracker dans
> `veridian-infra/todo/TODO-LIVE.md`.

**Côté Hub** :

| Env var | Prod | Staging |
|---|---|---|
| HMAC secret app | `<APP>_HUB_API_SECRET` | `<APP>_HUB_API_SECRET_STAGING` |
| Webhook token app | `<APP>_WEBHOOK_TOKEN` | `<APP>_WEBHOOK_TOKEN_STAGING` |
| Hub webhook token (envoi vers app) | `HUB_WEBHOOK_TOKEN_<APP>` | `HUB_WEBHOOK_TOKEN_<APP>_STAGING` |
| App URL | `<APP>_API_URL` | `<APP>_API_URL_STAGING` (ou via `${NOTIFUSE_API_URL:-default}` dans compose) |
| Admin secret Hub | `ADMIN_SECRET` | `ADMIN_SECRET` (idem var, valeur staging-only différente) |

Le compose Hub référence ces vars via `${VAR_STAGING:-default}` selon
l'environnement. Cf `compose/base.yml` + `compose/staging.yml` + `compose/prod.yml`.

**Côté app downstream** :

| Env var | Convention |
|---|---|
| HMAC secret (vient du Hub) | `HUB_API_SECRET` (identique prod/staging — c'est le `.env` qui change) |
| Hub webhook token (envoi vers Hub) | `HUB_WEBHOOK_TOKEN` |
| Hub URL | `HUB_API_URL` (ex `https://app.veridian.site` ou `https://hub.staging.veridian.site`) |

**Garde-fou obligatoire** : au boot, chaque app doit logger (sans le secret en
clair) les 8 premiers caractères du `HUB_API_SECRET` + l'environnement détecté
(`NODE_ENV` ou équivalent). Permet de débugger les désynchronisations en lisant
les logs côté Hub + côté app et comparant les empreintes.

**Rotation** : tous les 6 mois, coordonnée par l'agent Hub. Procédure de
bascule :
1. Génère un nouveau secret.
2. Stocke côté app dans `HUB_API_SECRET_NEXT` (pas `HUB_API_SECRET` encore).
3. App accepte les 2 secrets pendant 24h (compare avec les 2 en parallèle).
4. Hub passe au nouveau secret.
5. Après 24h, app supprime `HUB_API_SECRET_NEXT`, renomme `HUB_API_SECRET`.

### 6.6 Mode dev local (SKIP_HMAC)

> 🔥 Gravé en v1.1. Permet aux agents de coder en local sans monter un
> faux Hub HMAC.

Chaque app downstream **doit** supporter une env var `SKIP_HMAC=true` qui :

1. **N'est JAMAIS lue en production ou staging.** Une garde au boot vérifie :
   ```
   if SKIP_HMAC=true && NODE_ENV != "test" && NODE_ENV != "development":
     panic("SKIP_HMAC interdit en " + NODE_ENV)
   ```
2. Quand active : accepte n'importe quel header HMAC (ou aucun) et log un
   warning explicite à chaque request `WARN: HMAC bypass via SKIP_HMAC, NEVER in prod`.
3. Documenté dans le README de l'app (`Local development` section).

**Justification** : permet à un agent qui code en local de tester ses endpoints
contrat sans monter un mini-Hub. Le dev local doit rester rapide.

**Le contrat exige aussi** : tests unitaires en CI tournent **avec** HMAC vérifié
(SKIP_HMAC=false). Les tests E2E en CI peuvent utiliser SKIP_HMAC ou un Hub
mock — au choix de l'app, du moment que le test couvre le scénario contrat
(§12).

---

## 6bis. Autologin SSO-stack Veridian (3 couches)

> 🔥 Section ajoutée 2026-05-20 après brainstorm. **Scope** : ce SSO est
> **maison, interne à la stack Veridian** (Hub + apps downstream). Ce n'est
> **pas** du SSO entreprise au sens SAML/OIDC formel — voir
> `todo/2026-05-20-sso-entreprise-on-demand.md` (P5 on-demand pour quand
> un prospect en aura besoin).
>
> Le but ici est d'éviter au user de retaper email/password ou de cliquer
> sur un magic-link mail à chaque app qu'il visite dans la stack, tout en
> gardant une **résilience totale** si Hub tombe.

### 6bis.1 Vue d'ensemble — 4 couches dégradées

L'utilisateur arrive sur une app downstream (`<app>.app.veridian.site`).
L'app tente l'authentification dans cet ordre, premier succès gagne :

1. **Couche 1 — Hub broker (cas normal)**
   User clique "Open <app>" depuis Hub → Hub appelle
   `POST <app>.app.veridian.site/api/tenants/provision` (ou
   `/api/auth/issue-token`) en HMAC § 6.1 → l'app génère son **propre**
   token autologin local (cookie session app), redirige l'user vers
   `/auth/token?t=<token>` qui set le cookie et home la session.

2. **Couche 2 — Cookie cross-subdomain Hub (cas user direct)**
   User tape l'URL app direct dans son navigateur (bookmark, lien externe)
   → arrive sur `/login` app → la page check si un cookie
   `__Secure-authjs.session-token` est présent sur le domaine
   `.veridian.site` (visible depuis tous les subdomains) → si oui, l'app
   appelle `GET app.veridian.site/api/sso/whoami` server-side en forwardant
   le cookie → Hub valide la session et retourne
   `{user_id, email, exp, signature}` signé HMAC → l'app match `user_id`
   contre un workspace local et set sa propre session locale → redirect
   home. Pas de mail, pas de password, pas de friction.

3. **Couche 3 — Magic-link mail app (fallback Hub down OU pas de cookie)**
   Si couches 1 + 2 échouent (Hub HS, cookie absent, user inconnu) :
   l'user tape son email sur `/login` app → l'app génère un
   `magic_link_token` local (table `<app>_magic_links`, TTL 15 min) →
   envoie un mail via son propre canal SMTP (Brevo, Sendgrid, peu
   importe — **pas de dépendance Notifuse pour ne pas créer une chaîne
   de dépendance**) → click → cookie session app local → home. **Zéro
   dépendance Hub.** Résilience absolue.

4. **Couche 4 — Bounce OAuth Hub (choix explicite OAuth depuis l'app)**
   User est sur `/login` app (couches 1+2 ont échoué), il clique
   « Continuer avec Google » ou « Continuer avec Microsoft » → redirect
   vers `app.veridian.site/login?next=<encoded_url_app>` → Hub fait le
   flow OAuth (Auth.js v5 Google/Microsoft) → Hub valide `next` contre
   regex §6bis.8.2 (anti
   open-redirect) → Hub appelle l'endpoint contrat
   `POST <app>/api/sso/issue-magic-link` (HMAC §6.1) avec
   `{hub_user_id, email}` → l'app génère son magic link interne (réutilise
   sa logique couche 3) et le retourne → Hub `302` vers le magic link →
   user atterrit sur l'app, session locale créée. **Détails techniques :
   §6bis.8.**

### 6bis.2 Couche 2 — détails techniques

#### Cookie cross-subdomain côté Hub

Auth.js v5 par défaut set le cookie sur le domaine exact
(`app.veridian.site`). Il faut **explicitement** le forcer sur
`.veridian.site` (notez le `.` initial) :

```ts
// auth.ts Hub
cookies: {
  sessionToken: {
    name: '__Secure-authjs.session-token',
    options: {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      domain: '.veridian.site',  // ← critique
    },
  },
},
```

**Sécurité** : tous les subdomains `*.veridian.site` peuvent **lire** ce
cookie. Conséquences :

- Le cookie **doit rester `HttpOnly`** (lecture serveur via header Cookie
  uniquement, jamais via JS) pour qu'une XSS sur app A ne puisse pas
  l'exfiltrer.
- **Aucun subdomain user-content** (genre `user-uploads.veridian.site`
  où un user peut héberger du JS arbitraire) toléré. C'est un invariant
  d'archi.

#### Endpoint Hub `GET /api/sso/whoami`

- **Auth** : session Hub valide via le cookie cross-subdomain.
- **Réponse 200** :
  ```json
  {
    "user_id": "uuid-bridge",
    "email": "alice@bigcorp.com",
    "exp": 1234567890,
    "signature": "<hex hmac_sha256(per_app_secret, '${user_id}.${email}.${exp}')>"
  }
  ```
- **Réponse 401** si pas de session ou session expirée.
- **Signature HMAC par app** : chaque app a un secret distinct
  (`<APP>_HUB_API_SECRET` cf §6.5). Une compromission d'app A ne permet
  pas à app A de forger un whoami valide pour app B.
- **Côté app** : middleware `/login` Next.js qui call whoami server-side,
  valide la signature, match user_id contre un workspace local, crée la
  session locale, redirect.

#### Garde-fous

- **Anti-fixation** : `exp` court (~120s). Le user ne peut pas réutiliser
  une réponse whoami volée 1h après.
- **TimingSafeEqual** : la validation HMAC côté app doit utiliser
  `crypto.timingSafeEqual` (cf §6.1).
- **Pas d'auto-création** : si `user_id` ne matche aucun workspace local
  côté app, on **ne crée pas** un workspace en silence — on tombe en
  couche 3. La création de workspace passe par le flow Hub explicite
  (signup + provision §5.1).

### 6bis.3 Couche 3 — détails techniques

Chaque app maintient localement :

- Table `<app>_magic_links` : `(token, email, expires_at, used_at)`.
- Endpoint `POST /api/login/magic-link` qui prend `{email}`, génère token,
  envoie mail SMTP, log audit. **Rate limit** par IP + email (5 / 15 min).
- Endpoint `GET /auth/token?t=<token>` qui valide token, marque
  `used_at`, set cookie session app, redirect.

**Indépendance Hub** : aucun appel à Hub dans ce flow. L'app utilise sa
propre identité connue (workspaces déjà provisionnés). Si Hub est HS
pendant 1h, l'utilisateur connu de l'app peut toujours se logger.

**Pas de mot de passe local** (§3.8) : l'ancienne option P3 d'un mot de passe dans l'app
est retirée.

### 6bis.4 Mapping rôle / workspace

Au login (couches 1 et 2), l'app reçoit `{user_id, email}` du Hub.
L'app cherche en local :

- Membership existante via `user_id` → use cette workspace + rôle.
- Sinon, fallback sur le mapping email-domain → workspace par défaut
  (utile pour les enterprise futurs, sinon le user est isolé).
- Sinon, l'app **refuse** le login auto et tombe en couche 3.

Pas de création silencieuse de workspace. Le provisioning reste Hub-driven.

### 6bis.5 Diagramme de séquence (couche 2)

```
User browser              prospection.app.v.site       app.veridian.site
(cookie .v.site set)
       │                          │                            │
       │ GET / direct             │                            │
       ├─────────────────────────►│                            │
       │                          │ check cookie hub.session   │
       │                          │ → présent                  │
       │                          │                            │
       │                          │ GET /api/sso/whoami        │
       │                          │ (forward cookie)           │
       │                          ├───────────────────────────►│
       │                          │                            │ valide session
       │                          │                            │ retourne user_id
       │                          │ {user_id, email, sig}      │
       │                          │◄───────────────────────────┤
       │                          │ valide sig HMAC            │
       │                          │ match workspace local      │
       │                          │ set cookie prospection.    │
       │                          │ session locale             │
       │ 302 → /                  │                            │
       │◄─────────────────────────┤                            │
```

### 6bis.6 État au 2026-05-21 (audit cross-app)

| Couche | État Hub | État Prospection | État Notifuse | État Analytics | État CMS |
|---|---|---|---|---|---|
| 1 broker HMAC | ✅ | ✅ (Supabase nettoyé 2026-05-19, HMAC standard livré) | ✅ | n/a | n/a |
| 2 cookie cross-sub | ❌ pas câblé | ❌ | ❌ | ❌ | ❌ |
| 3 magic-link app | n/a | ✅ (Auth.js v5 magic + verify token, post-cleanup Supabase) | ✅ | n/a | n/a |

**Couche 1** : opérationnelle cross-app. HMAC `{ts}.{rawBody}` standard
gravé en §6.1. Compat legacy `email:ts` toujours acceptée côté Prospection
via flag `ACCEPT_LEGACY_HMAC` jusqu'à coupure 30j post-migration.

**Couche 2** : pas câblée. Roadmap reste pertinente — non bloquante pour
le P1 invitation (qui utilise `login_url` magic link explicite). À livrer
en sprint dédié quand le P1 est consolidé.

Roadmap :
1. Hub pose le cookie cross-subdomain `.veridian.site` (1 commit
   `auth.ts` + tests).
2. Hub expose `GET /api/sso/whoami` (~30 lignes + tests).
3. Chaque app cable son middleware `/login` (~30 lignes par app + tests).
4. Coordination cross-agent via tickets `todo/`.

**Couche 3** : opérationnelle Prospection + Notifuse. Pas applicable
Analytics/CMS (client_only via shadow cards, pas de self-login direct).

### 6bis.7 Logout cross-app + scope cookie par environnement (gravé v1.5)

> 🔥 Gravé en v1.5 (2026-05-21). Comble 2 angles morts identifiés.

#### 6bis.7.1 Logout cross-app — modèle "logout local"

Quand un user clique "Se déconnecter" dans une app downstream :

- **Comportement obligatoire** : l'app supprime UNIQUEMENT sa **session locale**
  (cookie `app.veridian.site` scoped sub-domain exact). Le cookie Hub
  cross-subdomain `.veridian.site` reste intact.
- **Conséquence** : l'app ne le reconnecte pas toute seule après ce clic (§6bis.8.0, point 2).
  Pour tout couper, l'user utilise « Se déconnecter partout » sur `app.veridian.site`.

**Pourquoi ce choix** :
- Standard SaaS B2B (Google Workspace, Slack, GitHub) : logout d'un produit
  ne déconnecte pas tout l'écosystème.
- Évite la confusion utilisateur : Bob fermerait Prospection sans réaliser
  qu'il se déconnecte aussi de Notifuse en cours d'usage.
- L'user gardant le cookie Hub peut toujours rentrer à nouveau via un click
  "Open <App>" depuis Hub Dashboard.

**Endpoint app obligatoire** :
```
POST /api/auth/logout
→ Clear le cookie session local
→ Redirect 302 vers /login (ou homepage si configuré)
→ NE TOUCHE PAS au cookie .veridian.site
```

**Endpoint Hub obligatoire** :
```
POST app.veridian.site/api/auth/signout
→ Clear le cookie .veridian.site (full logout)
→ Optionnel : émet un webhook tenant.session_revoked vers les apps pour
  invalider les sessions actives (P3, non bloquant)
```

**Comportement front-end app** :
- Bouton "Se déconnecter" en haut à droite (cosmétique standard).
- Optionnel : sous-menu "Se déconnecter de tout Veridian" qui redirige vers
  `https://app.veridian.site/auth/signout?return_to=<this_app>`. P2.

#### 6bis.7.2 Scope cookie staging vs prod

> ⚠️ Risque sécurité critique : si on pose le cookie `.veridian.site` en
> staging, il vise AUSSI la prod (`prospection.app.veridian.site` lit le
> cookie posé par `hub.staging.veridian.site`). Fuite de session.

**Règle gravée** :

| Environnement | Hub URL | Cookie scope |
|---|---|---|
| Prod | `app.veridian.site` | `domain: '.veridian.site'` |
| Staging | `hub.staging.veridian.site` | `domain: '.staging.veridian.site'` |
| Dev local | `localhost:3000` | `domain: undefined` (sub-domain exact) |

**Vérification automatique au boot** :

```typescript
// auth.ts Hub
const cookieDomain = process.env.DEPLOY_ENV === 'production'
  ? '.veridian.site'
  : process.env.DEPLOY_ENV === 'staging'
  ? '.staging.veridian.site'
  : undefined;

if (cookieDomain && !cookieDomain.startsWith('.')) {
  throw new Error('Cookie domain MUST start with "." for cross-subdomain SSO');
}
```

**Conséquence** : les apps downstream ont aussi un scope différent par env :
- Prosp prod cookie session : `prospection.app.veridian.site` (sub exact)
- Prosp staging cookie session : `prospection.staging.veridian.site` (sub exact)

Les cookies app **ne sont JAMAIS cross-subdomain** — seul le cookie Hub
l'est. Les apps fonctionnent en cookies isolés et utilisent le cookie Hub
en lecture seule via couche 2.

### 6bis.8 Couche 4 — Bounce OAuth Hub (gravé v1.6, 2026-05-23)

> 🔥 Section ajoutée 2026-05-23 après incident « ticket OAuth qui traîne ».
> **Objet** : standardiser le flow où une app downstream **délègue
> explicitement** l'auth au Hub (clic « Continuer avec Google/Microsoft »)
> et récupère l'user en session locale après. Couche 4 est l'**unique**
> chemin OAuth depuis une app downstream : aucune app n'implémente OAuth
> en local. Dette tech zéro, identité Veridian centralisée.
>
> **Extensibilité** : tout flow décrit ici est **agnostique au nom de
> l'app**. Ajouter `veridian-newapp` au futur ne demande **aucune
> modification Hub** — uniquement implémenter l'endpoint contrat
> §6bis.8.3 côté `veridian-newapp` et ajouter ses boutons.

#### 6bis.8.0 Connexion automatique et session longue (gravé v1.8, réécrit v1.9)

Décision Robert du 2026-11-07 : se connecter à toutes les apps sans ressaisie, comme Gmail. **Aucun
cookie de session sur `.veridian.site`**, ce domaine porte aussi des sites clients. Le cookie reste
sur le Hub, et le rebond fait le reste. Parcours par parcours, avec leur preuve :
`PARCOURS-IDENTITE.md`.

**Session du Hub.** Glissante d'un an : l'usage renouvelle, un an d'inactivité déconnecte.
- **`authAt`** est la date de connexion réelle. **Toute session fabriquée par le Hub la porte** : Auth.js (mot de
  passe, Google, Microsoft : callback `jwt`), One Tap, MFA (`/api/auth/mfa/verify`), impersonation. Tout nouveau
  `encode()` de JWT de session doit entrer dans la liste de `__tests__/contrat/authat-creation-session.test.ts`.
- **Révocation** : lue en base à chaque lecture de session, en comparant `authAt` à `users.sessions_valid_after`.
  **Jamais `iat`**, que chaque lecture réécrit (faille mesurée en prod le 07/11). Un jeton sans `authAt` tombe dès
  qu'une révocation existe. Compte supprimé : session révoquée. Base injoignable : on ne déconnecte personne.
- **Coupures** : « se déconnecter partout », mot de passe changé ou réinitialisé, compte supprimé : la session du Hub
  tombe au passage suivant et `revoke_sessions: true` part vers les apps. La réponse du Hub nomme les apps qui n'ont
  pas confirmé (`failed`, `endpoint_missing`) ; `not_in_app` et `not_configured` ne sont pas des échecs.
- **`AUTH_SECRET`** : le changer coupe toutes les sessions **du Hub** et les cookies d'étape en cours (rebond, MFA).
  Il ne coupe pas les sessions déjà ouvertes dans les apps, qui ne les perdent que par `revoke_sessions` ou leur
  propre expiration. Il ne touche ni le cookie hint (`SESSION_HINT_SECRET`) ni les signatures Hub vers apps.
- **Impersonation** : une heure à partir de son début réel (`authAt`), hors « déconnecter partout » et hors
  changement d'email ou de mot de passe.
- **MFA** : la session n'est émise qu'après le code (cookie signé d'étape 1 de 5 min, code à usage unique, 5 essais par
  fenêtre de 10 min). One Tap refuse un compte à double vérification. 0 compte MFA en prod au 07/11.
- **One Tap** : même durée et même `authAt` que les autres sessions, sans quoi la révocation et la preuve récente ne
  voient pas la session.
- **Preuve de connexion récente** (`authAt`, `lib/auth/recent-auth.ts`) : 24 h pour le changement d'email ou de mot de
  passe, la double vérification, le détachement d'un fournisseur et l'administration par session ; 7 jours pour la
  facturation (checkout et recharge de leads). Écran : `/login?reauth=1`.
- **IP client** : `cf-connecting-ip`, jamais le premier `X-Forwarded-For` (forgeable).
- **`next` et `callbackUrl`** : `next` (rebond) ne vise que `<app>.app.veridian.site` d'une app déclarée (staging à part,
  `DEPLOY_ENV=prod` comptant comme la production) ; `callbackUrl` (formulaires du Hub) n'est qu'un chemin interne.

**Rebond, côté Hub.** `GET /api/auth/bounce/prepare` puis `complete`, navigation de page seulement (iframe, fetch,
préchargement : 204 sans rien émettre). Cible = app déclarée dans `APP_ENV_MAP`, adresse prouvée, lien rendu par
l'app en https sur `*.veridian.site`. **Anti-boucle, par app, fenêtre de 30 s** (cookie `veridian-auto-bounce`,
jamais remis à zéro par `complete`) : les 2 premiers `auto=1` rebondissent ; le **3e est rendu à l'app sur la page
demandée** (où son essai unique, point 3, affiche la connexion) ; le **4e s'arrête sur `/login?bounce_failed=1`**.
Ouvrir trois outils différents à la suite n'est pas une boucle.

**Ce que chaque app doit faire**, sur une page protégée, en navigation complète (GET) seulement :

1. Sans session locale, rediriger vers
   `<hub>/api/auth/bounce/prepare?next=<url demandée encodée>&auto=1`, sauf dans les trois cas suivants.
2. **Déconnexion explicite** : un clic sur « Se déconnecter » pose un cookie local, levé à la
   prochaine connexion réussie. Tant qu'il est là, afficher sa page de connexion. Jamais de reconnexion
   silencieuse. Le bouton « Continuer » de cette page appelle le rebond sans `auto`.
3. **Un seul essai automatique** : poser avant de partir un cookie local de 5 minutes. S'il est déjà
   là au retour, afficher la page de connexion au lieu de repartir. Le lever à la connexion réussie.
4. **Jamais** de rebond automatique dans une iframe, sur un POST, ni sur une route d'API (répondre
   401).
5. `POST /api/sso/issue-magic-link` reçoit `next` en option : y renvoyer après connexion **si et
   seulement si** l'URL est sur l'origine de l'app, sinon sur l'accueil.
6. `revoke_sessions: true` (§3.8) coupe les sessions de l'utilisateur dans l'app.

**Tests de contrat que chaque app doit avoir en CI** (un par point, chacun vu échouer avant d'être cru) :

1. Sans session locale, une navigation GET protégée redirige vers `prepare` avec `next` encodé et `auto=1` ; une
   requête d'API répond 401 sans redirection.
2. Après le clic « Se déconnecter », la page protégée affiche la connexion et ne redirige pas vers le Hub ; le cookie est levé
   par une connexion réussie.
3. Cookie d'essai présent au retour : page de connexion, pas de second départ ; cookie levé à la connexion réussie.
4. Iframe (`Sec-Fetch-Dest: iframe`), POST et route d'API : jamais de rebond automatique.
5. `issue-magic-link` avec `next` d'une autre origine, `//hote`, `javascript:` : atterrissage sur l'accueil ; sur son origine : sur `next`.
6. `sync` avec `revoke_sessions: true` : la session ouverte avant l'appel est refusée après, y compris un cookie rejoué.

**Résultat attendu.** Session Hub ouverte : arrivée connectée sur la page demandée, sans saisie.
Pas de session Hub : écran de connexion du Hub, puis retour à la page demandée. Adresse non prouvée :
tableau de bord du Hub, lien de preuve envoyé.

**Mesure.**
- **Garde rapide** : `__tests__/contrat/` (révocation sans `iat`, `authAt` à chaque création de session, cibles des
  redirections du rebond, origines, navigation réelle, index des tests qui tiennent le reste).
- **Batterie système** : `pnpm test:systeme` (`e2e/systeme-sso/README.md`), vrai navigateur contre ce qui est servi.
- **Sonde de prod** : étape « Sonde identité » de `hub-ci.yml`, lectures seules, après chaque déploiement.
- **Comptes de test** : `e2e-sso-<run>-<a|b|np>@veridian.site`, créés par le chemin réel, notés avant usage, retirés
  par `delete-tenant` ; la batterie échoue s'il en reste.
- **`hub reconcile`** (dry-run, n'écrit rien) : par app `ok`, `endpoint_missing` ou `unreachable` (jamais « aucun
  écart » sans comparaison), plus `testResidue` (comptes de test au Hub et dans les apps, workspaces de test Notifuse,
  tenants sans utilisateur). Le cron horaire alerte au-dessus de `RESIDUE_SEUIL` (0 par défaut).
- **Coupure** : aucune depuis le 27/11 (VER-270). Le Hub tourne à deux copies sur deux nœuds et se met à jour une copie
  à la fois ; une copie arrêtée est remplacée sans raté mesuré (0 sur 260 sondes à la seconde).

#### 6bis.8.0.1 Connexion par le Hub seul : rebond silencieux et porte locale fermée (parente, 29/11)

Règle de Robert du 06/11 : les humains entrent par le rebond, le Hub est la seule source. Mesuré le 29/11 : Mail, Analytics
et Academy réaffichent leur page de connexion à une personne déjà connectée au Hub, et Analytics (mot de passe, code par
mail, lien magique, Google, GitHub, Microsoft) comme Mail (code par mail) ouvrent une connexion locale qui ne lit pas la
connexion obligatoire d'une organisation (§5.19.6). Deux obligations, pour chaque app où un humain se connecte :

1. **Rebond silencieux** (**ANNULÉ le 29/11**, v1.10 : il viendra par `prompt=none` de l'OIDC du Hub). Toute page protégée, ET la page de connexion elle-même, appliquent §6bis.8.0 point 1 : sans
   session locale, `GET <hub>/api/auth/bounce/prepare?next=<url demandée encodée>&auto=1`, avec ses exceptions (points 2 à
   4 : déconnexion explicite, essai unique de 5 min, jamais en iframe, POST ou API). Le CRM et Prospection le font déjà.
2. **Porte locale : le Hub dit si elle est fermée** (parente, 29/11). Avant d'ouvrir une connexion locale (code, lien, mot
   de passe), l'app appelle `POST <hub>/api/apps/porte-locale {"email"}`, signé comme ses événements (en-têtes
   `x-veridian-app`, `-timestamp`, `-nonce`, `-hub-signature` = HMAC-SHA256 de son secret sur `ts.nonce.corps`, nonce à usage
   unique). Réponse `{fermee, raison}` :
   - `adresse_prouvee` ou `connexion_obligatoire` → **fermée** : l'app répond `403 {"error":"connexion_par_le_hub"}` sans lire
     ni vérifier le secret, n'envoie aucun mail, et sa page propose le seul bouton « Continuer avec Veridian » (rebond sans `auto`) ;
   - `adresse_non_prouvee` (hors de toute organisation obligatoire) ou `inconnue` → **ouverte** : rien ne change ;
   - tout autre statut que 200 (Hub injoignable, 401, 429, 503) → **fermée** par défaut.
   Un fournisseur social qui revient sur un compte relié à adresse prouvée est refusé au retour, sans session. Ainsi
   l'obligation d'une organisation n'a qu'une porte à tenir, le rebond, où le Hub la lit, et un client non prouvé n'est
   jamais enfermé dehors : il garde sa porte jusqu'à sa première entrée par le Hub, qui prouve son adresse.

Un compte non relié (client d'avant le Hub) garde sa porte locale jusqu'à son rattachement ; il n'en existe plus de
nouveau, puisque le Hub crée seul les comptes. **Ordre obligatoire pour un compte existant** : l'adresse est d'abord prouvée
au Hub (`email_verified`), puis le compte est relié, puis sa porte locale se ferme. Relié sans adresse prouvée, il serait
enfermé dehors : le rebond ne délivre aucun lien à une adresse non prouvée (§6bis.8.0), et sa porte locale serait fermée.
Mesuré le 29/11 : trois clients réels d'Analytics ont un compte Hub sans adresse prouvée. Tranché par la parente le 29/11 :
aucun mail aux clients ; leur rattachement se fait à leur première entrée par le Hub (le lien qu'ils demandent prouve leur
adresse), et la route ci-dessus leur répond « ouverte » d'ici là, puis « fermée » d'elle-même.

**Mesure** : batterie, cas 61 (`e2e/systeme-sso/61-connexion-par-le-hub.spec.ts`) : A, l'adresse de l'app tapée avec une
session Hub ouverte arrive sans écran, page protégée comme page de connexion (captures `61-<app>.png`) ; B, chaque porte
locale d'un compte prouvé répond 403 `connexion_par_le_hub`, celle d'un compte non prouvé reste ouverte ; la route du Hub
répond juste aux deux. Prospection sert de témoin. Règle seule : `__tests__/lib/apps/porte-locale.test.ts` (dont
l'organisation obligatoire). Chaque app ajoute à sa CI le test du point 2 (vu échouer avant).

#### 6bis.8.1 Quand la couche 4 se déclenche

Couches 1+2 ont échoué (user pas reconnu via Hub broker ni cookie
cross-subdomain), couche 3 est dispo (magic link mail) MAIS le user
choisit explicitement OAuth. Bouton standard côté app `/login` :

```tsx
// Pattern standardisé pour TOUTE app downstream
<Button onClick={() => {
  const next = encodeURIComponent(window.location.href);
  window.location.href = `https://app.veridian.site/login?next=${next}`;
}}>
  <GoogleLogo /> Continuer avec Google
</Button>
// idem pour Microsoft — même bouton, même redirect Hub
```

L'app n'a **rien** d'autre à câbler côté front : pas de provider OAuth
local, pas de credentials Google/Microsoft, pas de callback. Couche 4
externalise tout au Hub.

#### 6bis.8.2 Côté Hub — gestion du param `?next=`

**Spec contractuelle (ce que le Hub DOIT faire)** :

0. N'appeler l'app que pour une adresse prouvée, et poser `email_proven: true` selon le §3.8.

1. **Accepter le param `next` sur `/login`** : `app.veridian.site/login?next=<encoded_url>`.
2. **Whitelist server-side (anti open-redirect)** : valider `next` contre
   le regex strict :
   ```
   ^https://(?:[a-z0-9-]+\.crm\.app|[a-z0-9-]+(?:\.app)?)\.veridian\.site(/.*)?$
   ```
   Le niveau `<slug>.crm.*` est réservé à Twenty, dont chaque workspace a son sous-domaine.
   - Rejeter tout autre domaine (un attaquant ne doit pas pouvoir
     détourner le bounce vers `evil.com`).
   - Pattern intentionnellement large : **toute future app
     `*.app.veridian.site` passe la whitelist sans modif Hub**. Pour l'appel
     HMAC, elle doit en plus être déclarée dans `APP_ENV_MAP`
     (`lib/auth/bounce-apps.ts`), sinon le rebond finit en `not_configured`.
   - Le `.app` est obligatoire dans le regex : sans lui, tous les hôtes réels
     étaient ignorés en silence et le rebond n'a jamais servi en prod jusqu'au
     06/11/2026.
   - Refuser `app.veridian.site` lui-même (pas de bounce vers Hub —
     redirect normal `/dashboard`).
3. **Persister `next` pendant le flow OAuth** : cookie temporaire
   `__Secure-veridian-next` (HttpOnly, sameSite=lax, TTL 10 min, scope
   exact `app.veridian.site`) OU param state Auth.js. **Jamais** dans
   l'URL OAuth public (fuite Referer).
4. **Après OAuth réussi** (Google ou Microsoft) :
   - Lire `next` (cookie/state).
   - Extraire le sous-domaine app : `<app>.app.veridian.site` → app name
     `<app>` (regex capture).
   - Appeler l'endpoint contrat §6bis.8.3 de l'app cible en HMAC §6.1.
   - Recevoir `{magic_link_url}` → effacer le cookie `next` →
     `302 magic_link_url`.
5. **Erreurs** :
   - `next` absent ou invalide → ignorer, redirect normal `/dashboard`.
   - App cible inatteignable / 5xx → page d'erreur Hub
     « Impossible de revenir sur <app> » avec CTA « Retour
     veridian.site » (pas de loop).
   - App répond `400 user_not_in_app` ou `400 hub_user_conflict` → page
     Hub `/auth/bounce/error?app=<app>&code=<code>` qui l'explique avec
     l'adresse de la session (« pas encore d'accès », « accès rattaché à
     un autre compte »), « me connecter avec une autre adresse » et le
     support. Jamais de retour muet au tableau de bord (08/11).
   - Tout refus laisse au Hub une ligne `[bounce][refus]` : app, code,
     hub_user_id, statut HTTP ; jamais l'adresse.
   - **Plusieurs comptes Hub pour une personne** : un compte d'app
     n'appartient qu'au premier compte Hub relié (`hub_user_id`) ; les
     autres reçoivent `hub_user_conflict`. Regrouper des comptes Hub est
     une décision humaine (fusion irréversible).

#### 6bis.8.3 Côté apps downstream — endpoint contrat OBLIGATOIRE

**Tout app downstream qui s'intègre au Hub DOIT exposer** :

```
POST /api/sso/issue-magic-link
Headers : X-Veridian-Hub-Signature (HMAC §6.1), X-Veridian-Timestamp
Body    : { "hub_user_id": "<uuid>", "email": "<string>" }
```

**Réponse 200** :
```json
{ "magic_link_url": "https://<app>.app.veridian.site/auth/token?t=<token>" }
```

**Réponse 400** :
```json
{ "error": "user_not_in_app", "hint": "no workspace for this hub_user_id" }
```

(L'user a un compte Hub mais aucun workspace dans cette app — le Hub
gère la redirection signup-app §6bis.8.2 point 5.)

**Réponse 5xx** : app HS, Hub affiche page d'erreur (cf. 6bis.8.2).

**Sémantique** :
- L'app **réutilise sa logique couche 3** (génération de magic_link
  local, table `<app>_magic_links`, TTL 15 min). C'est exactement le
  même mécanisme, juste déclenché par Hub au lieu d'un email.
- Si plusieurs workspaces pour ce user dans l'app : retourner le magic
  link vers le **dernier actif** (`MAX(workspaces.last_seen_at)` ou
  équivalent). L'user peut switcher après dans l'UI app.
- L'endpoint **ne crée jamais** de workspace. Pas d'auto-provisioning
  silencieux — cf. règle §6bis.2 « Pas d'auto-création ».

**Ce que l'app NE fait PAS** : pas de provider OAuth local, pas de
callback Google/Microsoft, pas de gestion de scope OAuth. Tout reste
au Hub.

**Emprunt (assistance, VER-263).** Quand un administrateur de plateforme entre chez un client depuis le Hub, le corps signé porte :

```json
"emprunt": { "id": "<ligne du journal du Hub>", "par": "<hub_user_id de l'administrateur | cle:ADMIN_SECRET>", "expire_le": "<ISO 8601>" }
```

- Champ absent : une entrée ordinaire. Champ présent : `hub_user_id` et `email` restent ceux du CLIENT, l'humain devant l'écran est `par`.
  Jamais l'adresse de l'emprunteur ni la raison : elles restent au journal du Hub, que le client ne lit pas.
- L'app **ouvre la session du client sans rien changer** : ni rôle, ni espace, ni dernière connexion présentée au client comme la sienne.
- L'app **garde trace** de l'entrée (`emprunt.id`, `emprunt.par`, client, heure), et l'attache à ce qui s'écrit pendant la session. Elle répond alors
  `"emprunt_journalise": true` à côté de `magic_link_url`. Sans ce champ, le Hub note `app_journalise: false` et ne suppose rien.
- L'app **borne la session à `expire_le`** et l'affiche. `expire_le` illisible ou passé : refuser (400 `emprunt_expire`).
- Côté Hub, pendant un emprunt : une heure au plus, aucun geste au Hub (403 `impersonation_interdite`, garde du middleware), ni `organisations`,
  ni `delegations`, ni espace créé à la première ouverture, ni pré-inscription consommée.
- Journal du Hub : `admin.impersonate.start` (avant l'entrée, sans trace pas d'entrée), `.consume`, `.app` (app, résultat, `app_journalise`), `.end`.
- **État (25/11)** : servi par le Hub, lu par aucune app. Chacune accepte le champ sans le connaître.

**Emprunt après la coupure du rebond (règle unique, 12/12).** Une app passée en OIDC (inscrite dans `APPS_OIDC`, §6bis.8.0) coupe son
rebond, mais **jamais l'emprunt** : `hub open` reste la seule porte de l'assistance, et elle passe par cette même route.
- `issue-magic-link` reste en place. Il vérifie toujours la signature (v2, §6.1) : sans signature valide, 401.
- Corps signé **avec** `emprunt` valide (`id`, `par`, `expire_le` lisible et futur) : le lien est émis comme avant, borné à `expire_le`,
  journalisé. Corps signé **sans** `emprunt` : 410 `rebond_coupe`. Exception : une sonde déclarée par l'app.
- Le Hub n'envoie plus d'entrée ordinaire à une app de `APPS_OIDC` : `bounce/complete` l'ouvre à l'adresse demandée, et c'est l'app qui
  fait `prompt=none`. L'emprunt seul continue d'appeler la route.
- L'OIDC avec un claim `act` (RFC 8693) n'est pas retenu : il demanderait un flux d'emprunt neuf dans chaque app, sans rien prouver de plus
  que la signature et le journal actuels.
- **Avant de couper**, l'app fait passer le cas de batterie « emprunt après coupure » (68) : ordinaire refusé en 410, emprunt entré sans
  écran de connexion, une ligne d'emprunt au journal de l'app.

#### 6bis.8.4 Cas particuliers

- **Adresse non prouvée** : aucun appel à l'app, retour au tableau de bord et envoi
  automatique du lien de preuve (§3.8).
- **`?next=` avec user déjà loggué au Hub** (cookie session Hub présent
  AVANT le clic « Continuer avec Google ») : skip OAuth, aller directement
  à l'étape « appeler issue-magic-link de l'app cible ». L'user n'aura
  même pas vu Google.
- **L'app cible est l'app où l'user clique** (boucle théorique
  app→Hub→app) : géré naturellement par l'étape 5 du flow Hub — la couche
  4 termine sur un magic_link app, donc l'user atterrit loggué sur l'app
  d'origine.
- **Staging** : whitelist staging = `^https://(?:[a-z0-9-]+\.crm|[a-z0-9-]+)\.staging\.veridian\.site(/.*)?$`.
  Cookie `next` scopé `hub.staging.veridian.site`. Pas de cross-pollution
  prod/staging (cf. §6bis.7.2).

#### 6bis.8.5 Tests contractuels obligatoires

L'app downstream DOIT couvrir en CI bloquant :

- `POST /api/sso/issue-magic-link` sans HMAC valide → 401.
- HMAC valide + body valide + user existe → 200 avec `magic_link_url`
  format `https://<self>.../auth/token?t=...`.
- HMAC valide + user inconnu en local → 400 `user_not_in_app`.
- Le magic link retourné, suivi par GET, log bien l'user (cookie session
  app posé).
- Rate limit : 10 issue-magic-link / minute / user (anti-abus si Hub
  compromis).

Le Hub DOIT couvrir en CI bloquant :

- `?next=https://evil.com` → ignoré, redirect `/dashboard` (regex strict).
- `?next=https://newapp.app.veridian.site/x` → flow nominal (regex large
  vérifie automatiquement la couverture des apps futures).
- `?next=https://prospection.app.veridian.site/` → flow nominal : un hôte réel de
  prod doit figurer dans les tests, jamais seulement une forme théorique.
- `?next` mal encodé → ignoré sans 500.

#### 6bis.8.6 Onboarding d'une nouvelle app — récap (mise à jour §11)

Une app `veridian-newapp` qui s'ajoute à la stack demande une seule chose au Hub
pour le bounce OAuth, sa déclaration (point 4) :

1. Implémenter l'endpoint `POST /api/sso/issue-magic-link` (cf.
   §6bis.8.3) — réutilise la logique magic_link couche 3.
2. Ajouter les 2 boutons standardisés sur `/login` (cf. §6bis.8.1).
3. Domaine DNS `newapp.app.veridian.site` (et `newapp.staging.veridian.site`).
4. Côté Hub, déclarer l'app dans `APP_ENV_MAP` (`lib/auth/bounce-apps.ts`) et poser
   `<APP>_API_URL` + `<APP>_HUB_API_SECRET`. La clé est le premier label de l'hôte :
   `analytics` pour Rybbit, `crm` pour Twenty (`CRM_API_URL`, `CRM_HUB_API_SECRET`),
   `academy` pour Academy (`ACADEMY_API_URL`, `ACADEMY_HUB_API_SECRET`).
   Le regex de la whitelist ne suffit pas à lui seul.
5. App à espace par utilisateur (CRM, Academy) : une entrée dans `ESPACE_APPS`
   (`lib/apps/espace-app.ts`), qui porte provisionnement, `metadata.<app>`, activation
   `tenant_apps`, plan initial et suppression. Depuis le 29/11 (VER-279), CRM, Analytics et
   Academy sont ouverts à TOUT compte (`lib/tenant-apps` : défaut ouvert) ; le rebond refuse
   (`user_not_in_app`) seulement un compte dont l'app a été coupée (`enabled=false`). Le CMS,
   qui s'éteint, reste réservé.
Aucune PR Hub, aucune migration Hub, aucun déploiement Hub n'est requis
pour onboarder l'OAuth de la nouvelle app.

---

## 7. Webhooks app → Hub

Endpoint Hub : `POST https://app.veridian.site/api/webhooks/<app_name>`

`<app_name>` ∈ `notifuse`, `prospection`, `analytics`, `cms`, ...

### 7.1 Événements obligatoires (à jour v1.5)

| Event | Quand | Payload `data` |
|---|---|---|
| `tenant.suspended` | App suspend localement (quota, admin) | `{suspended_at, reason}` |
| `tenant.resumed` | App resume localement | `{resumed_at}` |
| `tenant.soft_deleted` | App passe en soft_deleted localement (devrait jamais arriver — Hub initiateur, mais sécurité) | `{soft_deleted_at, reason}` |
| `tenant.touched` | User authentifié actif sur un tenant soft_deleted (cf §5.8.4) | `{user_email, user_action, route_hit}` |
| `tenant.purged` | App a purgé sa data localement après ordre Hub | `{purged_at, rows_deleted}` |
| `tenant.owner_changed` | App change l'owner (admin action) | `{old_owner_email, new_owner_email}` |
| `tenant.quota_exceeded` | Soft alert (pas blocking) | `{quota_type, current, limit}` |
| `tenant.member_role_changed` (§5.18.4) | Admin app change le rôle interne d'un membre | `{user_email, old_role, new_role, changed_by}` |
| `tenant.member_added` | Membre ajouté localement (cas pathologique : admin app a forcé via UI hors flow Hub) | `{user_email, role}` |
| `tenant.member_removed` | Membre retiré localement (idem) | `{user_email, reason}` |

### 7.2 Format payload standard

```json
{
  "event": "tenant.suspended",
  "tenant_id": "string",
  "occurred_at": "ISO8601",
  "data": { ... },
  "idempotency_key": "string (uuid v4)"
}
```

### 7.3 Comportement Hub

- `200 OK` si reçu et traité.
- `409 Conflict` si `idempotency_key` déjà traité dans les dernières 24h.
- `400 Bad Request` si payload invalide.
- Pour `5xx` côté Hub : l'app **doit retenter** avec backoff exponentiel (1s, 2s,
  4s, ..., max 1h). Hub idempotent sur la `idempotency_key`.

### 7.4 Stripe → Hub → apps (chaîne billing complète)

> 📦 **Section extraite vers `CONTRAT-BILLING.md` v2.0 (2026-05-22).** La
> chaîne `Stripe → Hub → apps`, le payload `update-plan`, le dunning, la
> réconciliation et l'articulation trial sont désormais spec'd dans le
> contrat billing dédié. Ce contrat-ci ne couvre plus le billing.

La chaîne billing complète (webhooks Stripe consommés par le Hub,
propagation HMAC `update-plan` vers les apps, immunité des plans offerts,
échec partiel de propagation) est gravée dans **`CONTRAT-BILLING.md`** :

- **§2** — frontière Stripe unidirectionnelle : un seul endpoint
  `POST /api/webhooks` côté Hub, les apps ne reçoivent jamais de webhook
  Stripe.
- **§3** — payload `update-plan` v2 versionné et figé.
- **§5** — dunning (`invoice.payment_failed`), géré entièrement Hub-side.
- **§6** — réconciliation POLL (`GET /api/tenants/{id}/billing-state`).

Les webhooks **app → Hub** non-billing (`tenant.touched`,
`tenant.member_role_changed`, etc.) restent décrits §7.1–§7.3 ci-dessus.
Le signal `tenant.activity_threshold_reached` transite par ce canal mais
sa **sémantique billing** (déclencheur de trial) est gravée
`CONTRAT-BILLING.md` §7.4.

### 7.5 Events COMPORTEMENTAUX — standard cross-app (gravé 2026-06-15)

> **C'est LE standard que TOUTE app émettrice doit suivre** pour pousser un
> event comportemental (cold ou web) vers le réconciliateur prospect du Hub.
> Gravé une fois ici → Analytics (`page.hit`), Notifuse (`email.*`) et toute
> app future émettent au MÊME format, le Hub ingère sans code spécifique par
> app. Distinct des events `tenant.*` (état tenant, §7.1) — ici on parle du
> **comportement d'un PROSPECT** (un humain identifié par son adresse mail,
> et à terme par un `vid` déterministe).
>
> Backend Hub : `lib/prospect/ingest.ts` (ingestion + scoring),
> `lib/prospect/scoring.ts` (barème), tables `hub_app.prospect_events` +
> `hub_app.prospect_scores` (migration `20260615120000`). Ticket :
> `todo/2026-06-15-reconciliateur-events-cold-web-prospect-scoring.md`.

> ### ⚠️ État d'alimentation au 2026-06-17 — réconciliateur ORPHELIN
>
> **Ce §7.5 spécifie un standard ; il ne décrit PAS un flux qui tourne.**
> Au 2026-06-17, le récepteur Hub est livré mais **AUCUN émetteur ne
> l'alimente** → le réconciliateur prospect ne reçoit **rien** en prod
> (`prospect_events` = 0 row, `prospect_scores` = 0 row).
>
> | Brique | État réel 2026-06-17 |
> |---|---|
> | **Récepteur Hub** (`ingestProspectEvent`, handlers `email.*`, tables, scoring) | ✅ **livré prod** (Lot 1) — prêt à recevoir, n'attend que des events |
> | **Émetteur Notifuse** (`email.opened/clicked/replied`) | ❌ **PAS câblé** — l'open/click EXISTE dans la DB Go Notifuse (`OpenEmail`→`SetOpened`, `VisitLink`→`SetClicked`) mais n'est **jamais `.Emit()`** vers le Hub. Ticket : `notifuse-veridian/todo/2026-06-17-emettre-events-comportementaux-email-opened-clicked-replied-hub.md` |
> | **Émetteur Analytics** (`page.hit`) | ❌ **PAS câblé** — ticket : `veridian-analytics/todo/2026-06-17-emettre-page-hit-vid-vers-hub-reconciliateur.md`. Côté Hub, la route réceptrice v1.4 Bearer reste à créer : `veridian-hub/todo/2026-06-17-creer-route-webhook-analytics-page-hit.md` |
> | **`vid` déterministe partagé** | ❌ **pas généré** (cf §7.5.4 étage 2) — jointure cold↔web sur `contact_email` uniquement |
>
> **Conséquence pour le lecteur** : ne pas conclure « le scoring prospect
> est livré, branchons le CRM ». La base — recevoir UN seul event réel —
> n'existe pas tant que les tickets émetteurs ci-dessus ne sont pas livrés.
> Le réconciliateur est un **récepteur prêt en attente d'émetteurs**.

#### 7.5.1 Schéma d'event uniforme

Tout event comportemental est un objet JSON :

```json
{
  "event": "email.clicked",
  "app": "notifuse",
  "tenant_id": "ws_acme",
  "vid": "vid_abc123",
  "contact_email": "prospect@acme.com",
  "occurred_at": "2026-06-15T10:00:00.000Z",
  "idempotency_key": "f47ac10b-58cc-4372-a567-0e02b2c3d479",
  "data": { "link_url": "https://...", "message_id": "msg_1" },
  "contract_version": "1.6"
}
```

| Champ | Obligatoire | Sémantique |
|---|---|---|
| `event` | ✅ | Type canonique. V1 : `email.opened`, `email.clicked`, `email.replied` (Notifuse), `page.hit` (Analytics, à venir). Un type inconnu est **ingéré pour forensics mais non scoré**. |
| `app` | ✅ | App émettrice : `notifuse`, `analytics`, ... (sélectionne le secret côté auth). |
| `tenant_id` | ✅ | Clé tenant telle que l'app la connaît. Notifuse = `notifuse_workspace_slug`. Le Hub résout le tenant UUID via le mapping (best-effort : workspace orphelin = event ingéré, `tenant_uuid` NULL). |
| `vid` | ⏳ étage 2 | ID prospect **déterministe** propagé cross-app (clé de jointure FORTE cold↔web). **Nullable au V1** — la jointure se fait alors par `contact_email`. Quand Notifuse le posera dans les liens `/t/` `/r/` et qu'Analytics le captera au hit, il deviendra la clé prioritaire. |
| `contact_email` | ✅ pour scorer | Adresse du prospect = **clé de jointure V1**. Un event sans email (ex : `page.hit` anonyme) est ingéré mais NON attribué à un prospect (donc non scoré) tant que le `vid` n'est pas câblé. |
| `occurred_at` | ✅ | ISO8601 de l'event côté app. Le Hub garde `max(lastEventAt, occurred_at)` (out-of-order safe). |
| `idempotency_key` | ✅ | UUID **unique par event** fourni par l'émetteur. Clé d'idempotence applicative (`prospect_events.idempotency_key` UNIQUE). Un replay ne **ré-incrémente jamais** le score. |
| `data` | optionnel | Payload brut spécifique (message_id, link_url, page_path, ...). Conservé tel quel dans `prospect_events.data` (JSONB). |
| `contract_version` | recommandé | Doit commencer par `1.`. Sinon log warn (non bloquant). |

#### 7.5.2 Transport & auth — DEUX voies, un seul handler

Le Hub accepte un event comportemental par **deux canaux**, qui se rejoignent
sur le MÊME `ingestProspectEvent` (zéro divergence de logique) :

1. **v1.4 Bearer (voie STANDARD, recommandée pour toute NOUVELLE app)** :
   `POST /api/webhooks/<app>` avec `Authorization: Bearer <APP_WEBHOOK_TOKEN>`,
   body au format §7.5.1, dédup transport via `webhook_dedup` (PK `(app,
   idempotency_key)`, §7.2/§7.3). C'est le format que **Analytics** doit
   émettre pour `page.hit`. Handler : table d'events injectée dans
   `lib/webhooks/<app>-handlers.ts`.
2. **Legacy HMAC (canal Notifuse existant, en service en prod pour
   `tenant.*` + `email.{sent,bounced,complaint}`)** :
   `POST /api/webhooks/notifuse` avec `X-Veridian-Notifuse-Signature` =
   `HMAC-SHA256(secret, "${ts}.${rawBody}")` + `X-Veridian-Timestamp` (ms),
   body `{event_id, event_type, tenant_id, occurred_at, data}`. Ici `event_id`
   sert de `idempotency_key`, `tenant_id` = workspace slug, et `contact_email`
   / `vid` voyagent dans `data`.
   ⚠️ **Les handlers `email.opened/clicked/replied` côté Hub sont PRÊTS sur
   ce canal, mais le fork Notifuse ne les émet PAS encore aujourd'hui.**
   L'emitter Go (`internal/service/veridian_webhook_emitter.go` /
   `internal/domain/veridian.go`) ne connaît que `email.{sent,bounced,complaint}`
   + `tenant.*` + quota/threshold ; l'open/click vit dans la DB Notifuse
   (`OpenEmail`→`SetOpened`, `VisitLink`→`SetClicked`) sans jamais être
   propagé au Hub. L'émission `email.opened/clicked/replied` **sera câblée**
   par le ticket Notifuse
   `2026-06-17-emettre-events-comportementaux-email-opened-clicked-replied-hub.md`.
   À retirer (le canal HMAC) quand Notifuse migrera sur v1.4 Bearer — le
   handler v1.4 est déjà prêt à prendre le relais sans changement.

> **Règle pour une nouvelle app (ex : Analytics)** : émettre en **v1.4 Bearer**.
> Pas de HMAC neuf. Ajouter `email.*`/`page.hit` à la `HandlerTable` de l'app
> dans `lib/webhooks/<app>-handlers.ts`, chaque handler appelle
> `ingestProspectEvent({ app, eventType, workspaceSlug: payload.tenant_id,
> idempotencyKey: payload.idempotency_key, occurredAt: payload.occurred_at,
> contactEmail: data.contact_email, vid: data.vid, data })`. Rien d'autre.

#### 7.5.3 Jointure & scoring

- **Jointure** : `vid` prioritaire (étage 2, quand câblé), **`contact_email`
  fallback** (V1). Un event non joignable (ni vid ni email) est ingéré pour
  audit mais ne déplace aucun score.
- **Barème V1** (synchrone, `lib/prospect/scoring.ts`, figé Robert 2026-06-15) :
  `email.opened` **+1** · `email.clicked` **+5** · `email.replied` **+20** ·
  `page.hit` **+3**. Additif, borné par event, sans decay temporel (feature
  post-volume). `prospect_scores.signals` garde le compteur par type
  (`{opened, clicked, replied, page_hit}`) pour expliquer un score.
- **Best-effort de bout en bout** : la résolution du tenant et le scoring ne
  bloquent jamais l'ingestion ; une erreur de persistance remonte au caller
  pour retry (legacy = 500 → backoff app ; v1.4 = `processed_at` reste NULL).

#### 7.5.4 Ce qui n'est PAS encore là (étage 2)

- Le `vid` déterministe partagé (Hub source) propagé dans les liens de tracking
  Notifuse + capté par Analytics : **pas câblé**. Tant que non câblé, la
  corrélation cold↔web repose sur `contact_email` (un `page.hit` anonyme ne se
  rattache donc pas encore à un prospect).
- L'écriture du score dans le CRM Twenty (priorisation) : hors périmètre du
  socle d'ingestion (lot suivant).

---

## 8. Pilotage des plans + lifecycle depuis le Hub

### 8.1 Endpoints admin Hub (livrés 2026-05-18)

| Endpoint | Auth | Rôle |
|---|---|---|
| `POST /api/admin/tenants/[id]/plan` | requireAdmin | Update plan + propagation app (HMAC) |
| `POST /api/admin/grant-plan` | requireAdmin | Legacy alias — deprecated, à dégager |
| `GET /api/admin/list-tenants` | requireAdmin | Liste tenants + plans actuels par app |

### 8.2 Body `POST /api/admin/tenants/[id]/plan`

```json
{
  "app": "notifuse|prospection|analytics|cms",
  "plan": "string (un plan supporté par l'app cible)",
  "trialEndsAt": "ISO8601|null (optionnel)",
  "reason": "string (optionnel, audit)"
}
```

**Comportement** :
1. Valide `plan` contre la liste des plans supportés par l'app.
2. Écrit `<app>Plan` dans `hub_app.tenants` (colonne typée — pas en JSON metadata).
3. Si l'app expose `/api/tenants/update-plan` HMAC → propage en synchrone.
4. Sinon → écrit côté Hub uniquement et retourne `warning` explicite.
5. Met à jour `trialEndsAt` si fourni (peut être `null` = free pour toujours).
6. Audit : 50 derniers changements dans `metadata.<app>_plan_history`.

### 8.3 Cas d'usage business

| Cas | Action |
|---|---|
| Robert vend un site vitrine, veut offrir Notifuse Pro à vie | `POST .../plan { app: "notifuse", plan: "lifetime_site_vitrine", trialEndsAt: null }` |
| Partenaire bizdev à qui on offre Prospection Pro 1 an | `POST .../plan { app: "prospection", plan: "lifetime_partner", trialEndsAt: "2027-05-18T..." }` |
| Compte interne Veridian (démo / E2E) | `POST .../plan { app: "notifuse", plan: "internal", trialEndsAt: null }` |
| Client paye Stripe, webhook → upgrade pro | Webhook handler → `POST .../plan { app: "notifuse", plan: "pro", plan_source: "stripe" }` (futur) |
| Admin downgrade un client problématique | UI admin Hub → dropdown → POST |

### 8.4 Roadmap pilotage

- ✅ Endpoint unifié `/api/admin/tenants/[id]/plan` (livré 2026-05-18)
- ✅ UI admin tenants avec 2 dropdowns plan + trial editable (livré 2026-05-18)
- ⚪ Endpoint programmatic `POST /api/external/tenants/<id>/plan` avec API key
  externe (pour scripts d'automatisation hors session admin web — à concevoir)
- ⚪ Webhook Stripe → mapping automatique `stripe_price_id` → `plan` côté Hub
  (aujourd'hui partiel dans `utils/stripe/prisma-sync.ts`)

### 8.5 Admin lifecycle panel

> 🔥 Gravé en v1.1. Page `/dashboard/admin/lifecycle` côté Hub. Restriction
> réseau §8.6.

#### 8.5.1 Vue agrégée

Tableau filtrable par status :
- `active` (default hidden)
- `suspended` (combien, depuis quand)
- `soft_deleted` (countdown affiché — vert si > 30j restants, orange 7-30j, rouge < 7j)
- `purge_eligible` (badge rouge "À PURGER OU RESTORE")
- `purged` (archive, lecture seule)

Colonnes par ligne :
- Email user owner
- Status + badge couleur
- Plan actuel (par app)
- `soft_deleted_at` si applicable
- `purge_eligible_at` countdown
- `last_touched_at` (le plus récent `tenant.touched` reçu, ou `last_user_activity_at` de l'usage-summary)
- Volume data agrégé (somme cross-app via `usage-summary`)
- Actions disponibles : `Suspend` / `Resume` / `Soft delete` / `Restore` / `Purge` / `View detail`

#### 8.5.2 Vue détail tenant

Page `/dashboard/admin/lifecycle/<tenant_id>` :
- Tous les champs du tenant Hub.
- Historique plan (cf §5.2 audit history).
- Historique lifecycle (transitions, qui les a déclenchées, quand).
- Section "Usage par app" : fan-out vers chaque `<app>/api/tenants/<id>/usage-summary`,
  affiche les metrics domain-specific.
- Section "Webhooks reçus" : 10 derniers événements `tenant.*` de cet tenant.
- Boutons d'action avec confirmation explicite (cf §8.5.3).

#### 8.5.3 Bouton "Purge maintenant"

> ⚠️ Critique. Action irréversible.

**UX obligatoire** :
1. Click "Purger maintenant" → modale s'ouvre.
2. Modale affiche :
   - Le slug du tenant en gros.
   - Un résumé du `usage-summary` (data volume, dernière activité).
   - Un input "Pour confirmer, tape le slug exact ci-dessous".
3. Bouton "Confirmer la purge" reste **disabled** tant que l'input ne matche pas
   exactement le slug.
4. Au click confirmer → POST `/api/admin/tenants/<id>/purge` avec le slug.
5. Loader pendant la propagation cross-app (chaque app fan-out → toutes les
   réponses agrégées).
6. Affiche le résumé `rows_deleted` par app.
7. Redirige vers la liste avec le tenant disparu (status `purged`).

#### 8.5.4 Action "Soft delete"

Plus simple, mais quand même confirmation modale :
- "Cela passera le tenant en mode dégradé paywall pour 90 jours."
- "Le tenant pourra encore voir son contenu floutés et payer pour réactiver."
- Bouton "Confirmer soft delete".

#### 8.5.5 Action "Restore"

Confirmation light (1 clic suffit) :
- "Annule le soft delete, le tenant repasse en `suspended`. À toi de cliquer
  `Resume` ensuite si tu veux le réactiver complètement."

#### 8.5.6 Bouton bulk "Tenants inactifs"

Filtre : `last_touched_at < NOW() - 90j AND status = 'active' AND plan IN ('free', 'freemium')`.
Affiche les candidats au soft delete proactif. Action de masse possible (mais
chaque ligne confirme individuellement — pas de "soft-delete all" en 1 clic).

### 8.6 Restriction réseau staging via Tailscale ✅ shipé 2026-05-19

> 🔥 Gravé en v1.1, **shipé en intégralité 2026-05-19** (élargi du scope
> "/admin/*" initial à TOUT le staging).

#### 8.6.1 État final shipé

**Tout `*.staging.veridian.site` est accessible uniquement via le tailnet
Veridian.** Effet net :

- Robert + machines Tailscale → accès complet à toutes les apps staging.
- Internet public → connection refused (Traefik ne bind plus l'IP publique).
- CI GitHub Actions → rejoint le tailnet via OAuth + step
  `tailscale/github-action@v3` avant le smoke test.

Plus besoin du middleware Next.js IP filter — la restriction est faite au
niveau réseau (Traefik ne sert que sur l'interface Tailscale).

#### 8.6.2 Composants concrets en place

**A — DNS Cloudflare** : `*.staging.veridian.site → 100.92.215.42` (IP
Tailscale de `dev-server-1`). Record A, proxied=false (CF ne peut pas
relayer vers IPs privées).

**B — Traefik bind Tailscale-only** : `~/traefik-staging/docker-compose.yml`
sur dev-pub :

```yaml
ports:
  - "100.92.215.42:80:80"
  - "100.92.215.42:443:443"
```

Backup compose pré-modif : `~/traefik-staging/docker-compose.yml.bak-2026-05-19`.

**C — Tailscale ACL** : section `tagOwners` avec `tag:ci-github` (cf
`~/tmp/tailscale-acl-veridian.jsonc` pour le format). Grant pour
`tag:ci-github` → `dst: ["*"]`.

**D — Tailscale OAuth client** : généré dans Trust credentials, scope
**Auth Keys Read+Write** avec tag `tag:ci-github`. Client ID +
Secret stockés en GitHub Secrets `TS_OAUTH_CLIENT_ID` /
`TS_OAUTH_SECRET` sur 3 repos (veridian-hub, veridian-prospection,
veridian-cms).

**E — Workflows CI** : step `tailscale/github-action@v3` inséré AVANT
les curl smoke staging :

```yaml
- name: Tailscale (connect runner to tailnet for staging smoke)
  uses: tailscale/github-action@v3
  with:
    oauth-client-id: ${{ secrets.TS_OAUTH_CLIENT_ID }}
    oauth-secret: ${{ secrets.TS_OAUTH_SECRET }}
    tags: tag:ci-github
    version: latest
```

Repos concernés (où les smoke steps tournent sur `ubuntu-latest`) :
- `veridian-hub/.github/workflows/hub-staging.yml`
- `veridian-prospection/.github/workflows/prospection-deploy-staging.yml`
- `veridian-cms/.github/workflows/cms-staging.yml`

**Notifuse skip** car son `deploy-staging` job tourne sur self-hosted
runner (= dev-pub lui-même = déjà sur tailnet).

**F — SSH port 22 reste public** : le `Deploy stack` step de chaque CI
SSH dans dev-pub via le port 22 public (clés autorisées dans
`/home/staging-deploy/.ssh/authorized_keys`). Non concerné par Tailscale.

#### 8.6.3 Piège connu — Tailscale Serve

Avant la mise en place, **un `tailscale serve` actif sur dev-pub
interceptait le port 443 Tailscale** et empêchait Traefik d'y répondre.
Symptôme : `TLS alert internal error` (TLS 80) sur tout SNI inconnu.

Diagnostic : `sudo tailscale serve status` sur dev-pub doit retourner
"No serve config". Si autre chose, fix avec :

```bash
sudo tailscale serve reset
```

ou bouger Tailscale Serve sur un autre port (`--https=8443`).

#### 8.6.4 Tests à conserver

- ✅ Test CI : Hub staging CI (run 26101569107, 2026-05-19) — step
  Tailscale + smoke = vert. Preuve end-to-end.
- ✅ Test manuel depuis device Tailscale : `curl
  https://hub.staging.veridian.site/api/health` = 200.
- ✅ Test manuel depuis device hors Tailscale (ou avec
  `--resolve hub.staging.veridian.site:443:37.187.199.185`) : connection
  refused (000).

#### 8.6.5 Restauration en cas de problème

Si on doit rebasculer staging public (urgence) :

1. **DNS** : `curl PATCH cloudflare dns_record content=37.187.199.185`.
2. **Traefik** : `cp ~/traefik-staging/docker-compose.yml.bak-2026-05-19
   ~/traefik-staging/docker-compose.yml && cd ~/traefik-staging && sudo
   docker compose down && sudo docker compose up -d`.
3. **CI** : `git revert <commit Tailscale step>` sur les 3 repos.

Backup intégral utilisable.

### 8.7 Config lifecycle ENV Hub

> 🔥 Gravé en v1.1. Variables globales pour v1.1, path d'évolution vers
> per-plan/per-tenant.

Côté Hub `.env` :

| Variable | Default | Rôle |
|---|---|---|
| `SOFT_DELETE_GRACE_DAYS` | `90` | Délai initial entre `soft_delete` et `purge_eligible` |
| `TOUCH_RESET_DAYS` | `90` | Délai ajouté à `purge_eligible_at` à chaque `tenant.touched` qualifié |
| `TOUCH_DEBOUNCE_HOURS` | `24` | Min entre 2 touches comptabilisées pour un même tenant |
| `HARD_DELETE_MIN_GRACE_DAYS` | `30` | Refuse une purge si `soft_deleted_at > NOW() - 30j` (sécurité même pour Robert) |
| `LIFECYCLE_AUDIT_RETENTION_DAYS` | `365` | Durée de conservation des logs lifecycle pour audit GDPR |

**Évolution v2 (roadmap)** :
- Map `PLAN_LIFECYCLE_OVERRIDES` qui permet d'avoir des durées différentes
  par plan (`lifetime_*` → 365j de grâce).
- Endpoint `POST /api/admin/tenants/<id>/lifecycle { graceDays, touchResetDays }`
  pour override par tenant.
- Path d'évolution lié à l'analyse "coût compute par tenant".

### 8.8 Migration des tenants existants vers v1.x

> 🔥 Pattern général de migration douce lors d'un bump de version contrat
> qui ajoute des colonnes ou états. Toujours **additif et idempotent**.

**Règle générale** :

1. **Script idempotent** côté app à exécuter au déploiement v1.x — backfill
   les nouvelles colonnes avec valeurs conservatrices (NULL ou default).
2. **Webhook `tenant.migrated_to_v1x`** émis pour chaque tenant backfilled
   avec le diff. Hub stocke dans `hub_app.tenant_migration_log` pour audit.
3. **`health` endpoint** remonte `contract_version: "1.x"`. Hub compare et
   appelle `update-plan` si désync détectée.
4. **Default rattrapage** : si l'app skip la migration, Hub normalise
   automatiquement au prochain appel `update-plan`. Dette tracée explicite.

**Bumps en cours** :

- v1.2 → v1.3 : backfill `plan_source`, quotas (livré 2026-05-18).
- v1.3 → v1.4 : backfill `hub_user_id` (§3.7) au premier contact HMAC. Pas
  de script batch — backfill progressif via les endpoints existants.
- v1.4 → v1.5 : pas de migration de données (changements doc/permissions
  uniquement).

### 8.9 Affichage shadow marketing pour les apps client_only

> 🔥 Gravé en v1.3 (2026-05-19). Cf §3.6 pour la décision business.

#### 8.9.1 Logique d'affichage Hub Dashboard

Dans `app/dashboard/page.tsx`, chaque card d'app a 3 états possibles :

1. **Active visible** : l'app est `self_serve: true` OU le tenant a un plan qui
   l'inclut (typiquement `lifetime_site_vitrine`). Card normale avec bouton
   "Open" ou "Commencer l'essai gratuit".

2. **Shadow grisée** : l'app est `client_only: true` ET le tenant n'a PAS de
   plan qui l'inclut. Card grisée, badge "Inclus avec un site Veridian",
   pas de bouton actif. Au click → modal explicative (§8.9.2).

3. **Cachée** : aucune (toutes les apps sont au moins en shadow pour
   discoverability marketing).

#### 8.9.2 Modal explicative (CTA shadow apps)

Quand un user click une card shadow grisée, une modale s'ouvre :

- **Titre** : "Veridian Analytics" (ou nom de l'app)
- **Body** : "Cette application est incluse avec l'achat d'un site vitrine
  Veridian. Découvre nos offres clé en main pour entrepreneurs et TPE."
- **Bouton primaire** : "Voir les sites Veridian" → ouvre
  `https://veridian.site/sites` dans un nouvel onglet (`target="_blank"
  rel="noopener"`).
- **Bouton secondaire** : "Fermer".

#### 8.9.3 Source de vérité

Le flag `client_only` / `self_serve` vient de `lib/pricing/plans.ts` (catalogue).
Une app n'est jamais hardcodée comme "shadow" — c'est dérivé du catalogue.

Si demain Robert décide qu'Analytics devient self-serve aussi, il flip le flag
dans le catalogue et la card devient automatiquement active pour tout le monde.

#### 8.9.4 Exception : owner de plan lifetime_site_vitrine

Pour un tenant avec un plan offert `lifetime_site_vitrine` (client qui a
acheté un site) :
- Les cards Analytics + CMS s'affichent **actives** (pas grisées).
- Bouton "Open Analytics" / "Open CMS" actif (même flow magic link que
  Notifuse).
- L'invité (member) de ce tenant voit aussi les cards actives.

---

## 8bis. Trial state machine cross-app (gravé 2026-05-21)

> Source de vérité business : `docs/PRICING-VERIDIAN.md` §"Flow trial complet".
> Implémentation Hub : `lib/trial/`, `app/api/cron/trial-tick/`,
> `app/api/webhooks/notifuse/` (handler `tenant.activity_threshold_reached`).
> Migration : `prisma/migrations/20260521150000_add_tenant_trials/`.
>
> 📦 **Interface billing extraite vers `CONTRAT-BILLING.md` §7 (2026-05-22).**
> La section ci-dessous documente l'**implémentation Hub-interne** de la
> state machine (schéma SQL `tenant_trials`, cron tick, décisions figées).
> Le **contrat cross-app** côté apps commerciales — comment le trial se
> traduit en `update-plan plan_source=stripe_trial`, pourquoi `stripe_trial`
> ≠ `stripe`, le signal `activity_threshold_reached` comme seul flux
> billing app→Hub — est gravé `CONTRAT-BILLING.md` §7. Une app qui
> consomme le trial lit `CONTRAT-BILLING.md`, pas cette section.

Le trial Pro 15j ne démarre PAS au signup (= attire les spammeurs et les
curieux). Il démarre quand le user a prouvé son engagement métier — pour
Notifuse = 5 emails envoyés lifetime. Le Hub orchestre la machine d'états
qui transforme ce signal en facturation potentielle, via un cron tick.

### 8bis.1 Schéma de la table `hub_app.tenant_trials`

```sql
CREATE TYPE hub_app."TrialState" AS ENUM (
  'eligible',           -- signal d'engagement reçu, en attente du cooldown 48h
  'trial_active',       -- trial Pro 15j en cours
  'trial_ending_soon',  -- (réservé, non utilisé : J+12 notif → on flag dans le
                        --  même état trial_active via ending_soon_notified)
  'expired',            -- trial terminé sans CB → downgrade plan=free effectué
  'converted'           -- trial terminé avec sub Stripe active → no-op (sub
                        --  Stripe a pris le relais)
);

CREATE TABLE hub_app.tenant_trials (
  tenant_id            TEXT      NOT NULL,    -- id Hub (UUID) ou slug app
  app                  TEXT      NOT NULL,    -- 'notifuse' | 'prospection' | 'analytics'
  state                hub_app."TrialState" NOT NULL,
  eligible_at          TIMESTAMPTZ,           -- timestamp réception webhook
  trial_started_at     TIMESTAMPTZ,           -- timestamp activation par le cron
  trial_ends_at        TIMESTAMPTZ,           -- = trial_started_at + 15 jours
  ending_soon_notified BOOLEAN   NOT NULL DEFAULT FALSE,
  expired_at           TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, app)
);
```

**PK composite (tenant_id, app)** : 1 trial par couple lifetime — pas de
re-trial même après expiration. Un user qui re-déclenche le seuil "5 mails"
sur Notifuse après un trial expiré reste en `expired`, l'UPSERT met juste à
jour `updated_at`.

**Index partiel** sur `trial_ends_at WHERE state = 'trial_active'` — le
cron tick scan ne paye que le coût des rows actives, pas l'historique
accumulé.

### 8bis.2 Machine d'états

```
   ┌─────────────────────────────────────────────────────────────┐
   │  free, no_trial (état implicite — aucune row tenant_trials) │
   └─────────────────────────────────────────────────────────────┘
                              │
        webhook tenant.activity_threshold_reached
        (5 mails Notifuse envoyés lifetime)
                              │
                              ▼
   ┌─────────────────────────────────────────────────────────────┐
   │  eligible (eligible_at = NOW)                               │
   └─────────────────────────────────────────────────────────────┘
                              │
        cron tick T+48h → activate
        (UPDATE tenant_trials + update-plan plan=pro
         + email "trial started" + Telegram Robert)
                              │
                              ▼
   ┌─────────────────────────────────────────────────────────────┐
   │  trial_active (trial_started_at, trial_ends_at = +15d)      │
   └─────────────────────────────────────────────────────────────┘
                              │
        cron tick T+12d → notify ending soon
        (UPDATE ending_soon_notified = TRUE
         + email "expire dans 3j")
                              │
                              ▼
   ┌─────────────────────────────────────────────────────────────┐
   │  trial_active (ending_soon_notified = TRUE)                 │
   └─────────────────────────────────────────────────────────────┘
                              │
        cron tick T+15d → finalize
                              │
                ┌─────────────┴────────────┐
   Stripe sub active        Pas de Stripe sub
        │                          │
        ▼                          ▼
   ┌──────────┐              ┌──────────┐
   │converted │              │ expired  │
   │ (no-op)  │              │+ plan=free│
   └──────────┘              └──────────┘
```

### 8bis.3 Endpoints

| Endpoint | Méthode | Auth | Rôle |
|---|---|---|---|
| `/api/webhooks/notifuse` (event `tenant.activity_threshold_reached`) | POST | Bearer `NOTIFUSE_WEBHOOK_TOKEN` | UPSERT row state=eligible |
| `/api/cron/trial-tick` | POST | Bearer `CRON_SECRET` | Avance les 3 phases (activate / notify / finalize) |

Le cron tick est invoqué par `.github/workflows/hub-trial-tick-cron.yml`
toutes les 30 minutes. Chaque phase scan max 100 rows par tick avec
`SELECT ... FOR UPDATE SKIP LOCKED` — pas de double activation si 2
instances tournent en parallèle.

### 8bis.4 Convention `plan_source` côté apps

Quand le Hub appelle `POST /api/tenants/update-plan` côté Notifuse au
moment de l'activation trial, le `plan_source` n'est pas dans le payload
v1 actuel (cf §5.2). Convention :

- Activation trial : `update-plan plan=pro` → côté Notifuse, la sémantique
  est "Pro avec deadline trial" — l'app a accès au `trial_ends_at` via le
  champ `trial` exposé sur `/api/limits` (cf §5.17). C'est le **Hub** qui
  garde l'état trial, l'app sait juste "ce tenant est en pro avec un trial".
- Expiration trial sans CB : `update-plan plan=free` → l'app passe en mode
  lecture seule (cf §5.9 paywall obfusqué).
- Conversion (sub Stripe active à J+15) : **pas** d'appel update-plan
  supplémentaire — le dispatcher Stripe a déjà posé plan=pro via la sub.

### 8bis.5 Décisions figées (Robert 2026-05-21)

| Paramètre | Valeur figée | Constante code |
|---|---|---|
| Délai entre signal et activation | 48h | `TRIAL_ELIGIBLE_WAIT_HOURS` |
| Durée du trial | 15 jours | `TRIAL_DURATION_DAYS` |
| Délai notif "expire bientôt" | J+12 (3j avant fin) | `TRIAL_NOTIFY_ENDING_SOON_DAYS` |
| Seuil Notifuse | 5 mails lifetime | constante côté Notifuse |
| Re-trial possible ? | Non, 1 trial par tenant lifetime | PK (tenant_id, app) |
| Sender email trial | Hub → Brevo (cohérent avec autres mails Hub) | `lib/email/send.ts` |

Si Robert change l'un de ces paramètres, modif des constantes dans
`lib/trial/constants.ts` + mention dans le CHANGELOG du contrat.

### 8bis.6 Apps non-Notifuse

Prospection et Analytics n'émettent pas encore de webhook
`tenant.activity_threshold_reached`. Leur seuil d'engagement métier reste
à définir (Prospection : 5 leads scrapés ? Analytics : 100 events trackés ?).
Tant qu'aucun webhook n'arrive pour ces apps, la state machine reste
inactive pour leurs tenants (= comportement par défaut "free silencieux").

Le cron tick `callUpdatePlan` ne fait rien si `app !== 'notifuse'` (log
seulement). Quand un agent câble une autre app, étendre le switch dans
`app/api/cron/trial-tick/route.ts` avec le client correspondant.

---

## 9. Inventaire features payantes par app

> 🚧 Section à remplir par chaque agent d'app. Le template ci-dessous est figé,
> chaque agent rédige sa colonne.

### 9.1 Template obligatoire pour chaque app

Chaque app doit déclarer dans `<app>/docs/features-by-plan.md` :

```markdown
# Features par plan — <App Name>

## Plans supportés
- free / pro / enterprise (+ lifetime_*, internal)

## Matrice features × plans

| Feature | free | pro | enterprise | lifetime_* | internal |
|---|---|---|---|---|---|
| Quota X | 1000 | 50000 | illimité | = pro | illimité |
| Feature Y | ❌ | ✅ | ✅ | ✅ | ✅ |
| Feature Z | ❌ | ❌ | ✅ | ✅ | ✅ |

## Enforcement
- Code paywall : `<app>/lib/paywall.ts` (helper `requireActivePlan(tenantId)`)
- Middleware : retourne 402 Payment Required sur endpoints payants si plan
  insuffisant
- UI : composant `<UpgradePrompt feature="X" />` affiche le CTA upgrade vers
  l'URL Hub `/pricing`
```

### 9.2 État actuel par app

| App | features-by-plan.md | Paywall code | Statut |
|---|---|---|---|
| **Notifuse** | ⚪ À rédiger | Existant (`PlanQuotas` map dans `internal/domain/veridian.go`) | Quotas emails OK, autres features à figer |
| **Prospection** | ⚪ À rédiger | Partiel — `PLAN_LIMITS` dans config mais paywall non systématique | À aligner |
| **Analytics** | ⚪ À rédiger | Inexistant — pas encore monétisé | Roadmap P2 |
| **CMS** | ⚪ À rédiger | Inexistant | Roadmap P2 |

### 9.3 Process d'ajout d'une feature payante

1. L'agent app propose la feature + son enforcement dans son `features-by-plan.md`.
2. Brainstorm avec Robert sur les plans qui débloquent la feature + impact pricing.
3. L'agent Hub valide la cohérence cross-app (ex: une feature qui débloque dans
   Notifuse `pro` doit aussi être dans `lifetime_site_vitrine` car Pro = vente
   incluse).
4. PR sur l'app + mise à jour de la matrice dans ce contrat (§9.2).

---

## 10. Matrice de conformité

> ⚠️ Cette section est mise à jour à chaque ship cross-app. Toute valeur ❌ doit
> être trackée dans `veridian-infra/todo/TODO-LIVE.md`.

### 10.1 Endpoints downstream

> Mise à jour 2026-05-21 (v1.4) suite à l'audit cross-app exhaustif.
> Mise à jour 2026-05-22 (v1.6) : Analytics branchée — endpoints socle B3.

| Endpoint | Notifuse | Prospection | Analytics | CMS |
|---|---|---|---|---|
| 1. `POST provision` (§5.1) | ✅ | ✅ | ✅ B3 2026-05-22 | ❌ |
| 2. `POST update-plan` (§5.2) | ✅ | ✅ | ❌ | ❌ |
| 3. `POST attach-owner` (§5.3) | ✅ | ✅ | ✅ B3 2026-05-22 | ❌ |
| 4. `POST suspend` (§5.4) | ✅ | ✅ | ❌ | ❌ |
| 5. `POST resume` (§5.4) | ✅ | ✅ | ❌ | ❌ |
| 6. `GET health` (§5.5) | ✅ | ✅ | ✅ B3 2026-05-22 | ❌ |
| 7. `POST generateMagicLink` (§5.6) | ✅ | ✅ | ❌ | ❌ |
| 8. `POST soft-delete` (§5.8.1) | ✅ | ✅ | ❌ | ❌ |
| 9. `POST restore` (§5.8.2) | ✅ | ✅ | ❌ | ❌ |
| 10. `POST purge` (§5.8.3) | ✅ | ✅ | ❌ | ❌ |
| 11. `GET usage-summary` (§5.8.5) | ✅ | ❌ supprimé le 15/11/2026 (ed71da3) | ❌ | ❌ |
| 12. `POST touch` (§5.8.4 endpoint) | ✅ | 🟡 helper non câblé | ❌ | ❌ |
| 13. `GET /limits` (v1.2+) | ✅ | 🟡 partiel | ❌ | ❌ |
| 14. `POST rotate-api-key` (§5.15) | ❌ | ❌ | ❌ | ❌ |
| 15. `POST transfer-owner` (§5.16) | ❌ | 🟡 stub | ❌ | ❌ |
| 16. `POST sync-member` (§5.18.3) | ❌ | ❌ | ❌ | ❌ |
| 17. `POST remove-member` (§5.19.2) | ❌ | ❌ | ❌ | ❌ |
| 18. `POST restore-member` (§5.20) | ❌ | ❌ | ❌ | ❌ |
| 19. `POST freeze-members` (§5.21) | ❌ | ❌ | ❌ | ❌ |
| 20. `POST unfreeze-members` (§5.21) | ❌ | ❌ | ❌ | ❌ |
| 21. `POST attach-member` workspace (§5.22.2 NEW) | ❌ ticket | ❌ ticket | ❌ | ❌ |
| 22. `GET /api/users/by-email` (§5.12, discovery) | ❌ | ❌ | ❌ | ❌ |

**Score conformité (livré + partiel) au 2026-05-22** :
- Notifuse : **13/22 = 59 %** (socle + lifecycle solides, multi-membre + discovery TODO)
- Prospection : **13/22 = 59 %** (idem socle, multi-membre + discovery TODO)
- Analytics : **3/22 = 14 %** (socle B3 branché — provision, attach-owner, health ;
  update-plan + suspend/resume + magic link TODO, cf tickets S3)
- CMS : **0/22** (pas branchée)

### 10.2 Plans supportés

| Plan | Notifuse | Prospection | Analytics | CMS |
|---|---|---|---|---|
| `free` / `freemium` | ✅ `free` | ✅ `freemium` | ❌ | ❌ |
| `starter` | ❌ | ⚠️ Listé Hub, pas implémenté | ❌ | ❌ |
| `pro` | ✅ | ✅ | ❌ | ❌ |
| `business` | ✅ | ❌ | ❌ | ❌ |
| `enterprise` | ✅ | ✅ | ❌ | ❌ |
| `lifetime_site_vitrine` | ✅ | ❌ | ❌ | ❌ |
| `lifetime_partner` | ✅ | ❌ | ❌ | ❌ |
| `internal` | ✅ | ❌ | ❌ | ❌ |

### 10.3 Webhooks app → Hub

> Mise à jour 2026-05-23 : handlers v1.4 côté Hub étendus pour matérialiser
> les events dans `tenants.metadata.<app>_*` (Niveau 2 du tenant sync, cf
> `veridian-hub/lib/sync/snapshot-updater.ts` et
> `veridian-hub/todo/2026-05-20-tenant-sync-strategy.md`). Côté apps,
> l'émission reste à livrer — tickets dans `notifuse-veridian/todo/` et
> `veridian-prospection/todo/` (`2026-05-23-emit-webhook-events-niveau2-sync.md`).

| Event | Hub handler v1.4 | Notifuse émet | Prospection émet | Analytics | CMS |
|---|---|---|---|---|---|
| `tenant.suspended` | ✅ matérialise `<app>_status='suspended'` + `_suspended_at` + `_suspended_reason` | ⚠️ Partiel (legacy HMAC) | ❌ ticket | — | — |
| `tenant.resumed` | ✅ reset suspended_* + `<app>_resumed_at` | ⚠️ Partiel (legacy HMAC) | ❌ ticket | — | — |
| `tenant.soft_deleted` | ✅ `<app>_status='deleted'` + `<app>_soft_deleted_at` | ❌ | ❌ ticket | — | — |
| `tenant.purged` | ✅ `<app>_purged_at` + `<app>_purged_rows` | ❌ | ❌ ticket | — | — |
| `tenant.owner_changed` | ✅ append `<app>_owner_history` (10 derniers) | ❌ | ❌ ticket | — | — |
| `tenant.quota_exceeded` | ✅ last-known `<app>_quota_*` | ⚠️ Partiel (legacy HMAC) | ❌ ticket | — | — |
| `tenant.member_added` | ✅ append `<app>_member_events` (50 derniers) | ❌ | ❌ ticket | — | — |
| `tenant.member_removed` | ✅ append `<app>_member_events` | ❌ | ❌ ticket | — | — |

### 10.3.1 Stratégie de sync 3-niveaux (livré Hub côté code 2026-05-23)

Hub a livré l'infrastructure complète des 3 niveaux du
[ticket sync](../todo/2026-05-20-tenant-sync-strategy.md). Statut par niveau :

| Niveau | Code Hub | Endpoints downstream | Effet observable |
|---|---|---|---|
| **1 — Discovery pull** | ✅ `lib/sync/discovery.ts` (HMAC, parallèle, timeout 2s, dégradation gracieuse) | ❌ 0/4 apps livrent `GET /api/users/by-email` | Tant que 0 app → `{found:false}` partout. À mesure que chaque app livre, ses cards apparaissent au login. |
| **2 — Webhook push** | ✅ Handlers v1.4 étendus + `lib/sync/snapshot-updater.ts` matérialise dans `tenants.metadata.<app>_*` | ❌ Apps n'émettent pas encore les events v1.4 — tickets posés | Aucun effet visible tant qu'aucune app émet ; quand elles émettront, snapshot Hub auto-sync sans pull. |
| **3 — Cron reconcile** | ✅ `POST /api/cron/reconcile-tenants` (hourly via `.github/workflows/hub-reconcile-cron.yml`) | Dépend du Niveau 1 (interroge via discovery) | **Mode dry-run uniquement (P0)**. Log structuré Grafana Loki + alerte Telegram si drifts > 5 (configurable via `RECONCILE_ALERT_THRESHOLD`). Auto-repair opt-in seulement quand discovery est généralisé. |

### 10.4 Auth & sécurité

> Mise à jour 2026-05-21 (v1.4).
> Mise à jour 2026-05-22 (v1.6) : Analytics couvre le socle sécurité HMAC (B3).

| Item | Notifuse | Prospection | Analytics | CMS |
|---|---|---|---|---|
| HMAC standard `{ts}.{body}` | ✅ | ✅ (`hmac.ts` + 19 tests) | ✅ (`veridian-bridge/src/hub-hmac.ts`) | — |
| Anti-replay timestamp 5min | ✅ | ✅ | ✅ | — |
| Comparaison temps constant | ✅ | ✅ (`crypto.timingSafeEqual`) | ✅ (`crypto.timingSafeEqual`) | — |
| Pas de password user en DB | ✅ | ✅ | ✅ (jamais stocké côté bridge) | — |
| Magic link only auth | ✅ | ✅ | — (pas encore d'auth user côté bridge, voir S3) | — |
| Legacy HMAC accepté (transition) | — | ✅ flags `ACCEPT_LEGACY_HMAC` / `ACCEPT_LEGACY_BEARER` | — | — |
| SKIP_HMAC bloqué en prod/staging | ✅ | ✅ | ✅ (`assertSkipHmacAllowed()`) | — |

### 10.5 Tests d'intégration

| Test | Notifuse | Prospection | Analytics | CMS |
|---|---|---|---|---|
| Scénario provision idempotent (Cas A/B/C §5.1) | ✅ shipé 2026-05-18 (SHA 445a8ac4) | ⚠️ À vérifier | — | — |
| Scénario attach-owner | ✅ | ❌ | — | — |
| Scénario suspend/resume cycle | ⚠️ Partiel | ❌ | — | — |
| Scénario health avant/après attach | ✅ | ❌ | — | — |
| Scénario soft-delete + paywall obfuscation (v1.1) | ❌ | ❌ | ❌ | ❌ |
| Scénario touch → repousse purge_eligible (v1.1) | ❌ | ❌ | ❌ | ❌ |
| Scénario purge avec garde-fous (v1.1) | ❌ | ❌ | ❌ | ❌ |
| Scénario plan_source immunité Stripe (v1.1) | ❌ | ❌ | ❌ | ❌ |
| Format erreurs standardisé §5.10 (v1.1) | ❌ | ❌ | ❌ | ❌ |

### 10.6 Mode dégradé paywall obfusqué (v1.1)

| Item | Notifuse | Prospection | Analytics | CMS |
|---|---|---|---|---|
| Liste `SENSITIVE_FIELDS` documentée | ❌ | ✅ (code, à doc) | ❌ | ❌ |
| Obfuscation côté serveur (33% + bullets) | ❌ | ✅ | ❌ | ❌ |
| 402 sur écritures | ❌ | ⚠️ Partiel | ❌ | ❌ |
| Composant `<Paywall>` modale | ❌ | ✅ | ❌ | ❌ |
| Composant `<BlurredText>` UI | ❌ | ✅ | ❌ | ❌ |
| Activation sur `soft_deleted` | ❌ | ❌ (pas encore de soft_delete) | ❌ | ❌ |
| Activation sur `trial_expired` | ❌ | ✅ | ❌ | ❌ |

### 10.7 Observabilité §13 (v1.1)

| Item | Notifuse | Prospection | Analytics | CMS |
|---|---|---|---|---|
| Logs JSON structurés avec `tenant_id` | ⚠️ À vérifier | ⚠️ À vérifier | ❌ | ❌ |
| Endpoint `/metrics` Prometheus | ❌ | ❌ | ❌ | ❌ |
| Alertes Grafana (cf §13.4) | ❌ | ❌ | ❌ | ❌ |

### 10.8 Idempotency-Key (v1.1)

| Endpoint | Notifuse | Prospection | Analytics | CMS |
|---|---|---|---|---|
| `provision` accepte Idempotency-Key | ❌ | ❌ | ❌ | ❌ |
| `update-plan` accepte Idempotency-Key | ❌ | ❌ | ❌ | ❌ |
| `soft-delete` accepte Idempotency-Key | ❌ | ❌ | ❌ | ❌ |
| `purge` accepte Idempotency-Key | ❌ | ❌ | ❌ | ❌ |
| Stockage `veridian_idempotency_keys` | ❌ | ❌ | ❌ | ❌ |
| Cleanup cron expired | ❌ | ❌ | ❌ | ❌ |

### 10.9 Multi-membre cross-app (v1.3)

| Item | Notifuse | Prospection | Analytics | CMS |
|---|---|---|---|---|
| `POST /api/tenants/<id>/sync-member` | ❌ | ❌ | ❌ | ❌ |
| `POST /api/tenants/<id>/remove-member` | ❌ | ❌ | ❌ | ❌ |
| Webhook `tenant.member_role_changed` | ❌ | ❌ | ❌ | ❌ |
| Migration backfill `hub_app.tenant_members` au deploy | — | ❌ ticket déposé | — | — |
| Freeze members soft warning §5.21 | ❌ | ❌ | ❌ | ❌ |
| Mode dégradé paywall sur members frozen | ❌ | ❌ | ❌ | ❌ |

### 10.10 Shadow marketing apps (v1.3)

| Item | Hub | Notifuse | Prospection | Analytics | CMS |
|---|---|---|---|---|---|
| Flag `self_serve`/`client_only` dans catalogue | ✅ v1.3 | self_serve | self_serve | client_only | client_only |
| Card grisée + badge si client_only et pas lifetime | ❌ TODO | — | — | — | — |
| Modal CTA "Voir les sites Veridian" | ❌ TODO | — | — | — | — |
| Activation auto si tenant=lifetime_site_vitrine | ❌ TODO | — | — | — | — |

### 10.11 P1 Invitation cross-app (v1.4 — §5.22)

> Audit 2026-05-21. Status par composant.

**Hub-side** :

| Composant | État | Commit |
|---|---|---|
| Migration Prisma `cross_app_invitations` | ✅ | `d2d5b01` |
| `POST /api/invitations/create` (HMAC m2m) | ✅ | `857bdb3` |
| `GET /api/invitations/[token]/verify` (public) | ✅ | `186b59a` |
| `POST /api/invitations/[token]/accept` étape 4a (session Hub) | ✅ | `e8adb50` |
| Étape 4b : call HMAC `attach-member` vers apps | 🟡 bloqué apps | `lib/invitations/accept.ts:112` TODO |
| `POST /api/invitations/revoke/[id]` | ✅ | `dce6f78` |
| UI `/invite/[token]/page.tsx` (accueil + état token) | 🟡 partiel | — |
| Boutons OAuth si non loggué + redirect post-accept | ❌ TODO | — |
| Email MJML "Invitation" via Notifuse | ❌ TODO | étape 7 |
| E2E Playwright invite→email→click→accept→redirect | ❌ TODO | étape 8 |
| Secrets ENV `HUB_INVITATION_SECRET_{NOTIFUSE,PROSPECTION,ANALYTICS,CMS}` | 🟡 à provisionner via Nomad Variable nomad/jobs/hub | — |

**Apps downstream** :

| Item | Notifuse | Prospection | Analytics | CMS |
|---|---|---|---|---|
| `POST /api/veridian/workspaces/[id]/attach-member` (§5.22.2) | ❌ ticket `2026-05-21-hub-attach-member-endpoint.md` | ❌ ticket idem | — | — |
| Colonne `users.hub_user_id` (UNIQUE NULL) | ❌ | ❌ | — | — |
| Backfill `hub_user_id` au premier contact Hub | ❌ | ❌ | — | — |
| Audit log `workspace.member.attached_via_hub` | ❌ | ❌ | — | — |

---

## 11bis. Permissions et droits utilisateur cross-app (gravé v1.5)

> 🔥 Nouvelle section v1.5. Centralise QUI peut faire QUOI dans
> l'écosystème Veridian. Auparavant éparpillé (§5.18, §5.19, §5.16, etc.).

### 11bis.1 Rôles canoniques

L'écosystème Veridian distingue **3 niveaux** de rôles :

#### 11bis.1.1 Niveau plateforme (Hub-level)

| Rôle | Stocké | Donné par |
|---|---|---|
| `platform_admin` | `hub_app.users.role = 'admin'` | Manuel (Robert) |
| `platform_user` | `hub_app.users.role = 'user'` (default) | Signup |

`platform_admin` = Robert + futurs employés support Veridian. Accès au
`/dashboard/admin/*` derrière Tailscale (§8.6) + `requireAdmin()` côté code.

#### 11bis.1.2 Niveau tenant (Hub-level)

| Rôle | Stocké | Donné par |
|---|---|---|
| `tenant_owner` | `hub_app.tenants.user_id == user.id` | Provisioning (§5.1) ou transfer-owner (§5.16) |
| `tenant_admin` | `hub_app.tenant_members.role = 'admin'` | invite-member avec role=admin OU élévation par owner |
| `tenant_member` | `hub_app.tenant_members.role = 'member'` (default) | invite-member |

**1 tenant a exactement 1 `tenant_owner`** (le user qui a provisionné, ou
celui qui a reçu le transfert). Plusieurs `tenant_admin` possibles.
`tenant_member` = par défaut, base de la matrice §3.5 seats.

#### 11bis.1.3 Niveau workspace (app-level, peut différer entre apps)

Chaque app downstream définit ses propres rôles internes. Le Hub n'est
PAS autoritatif là-dessus (§5.18.4 webhook informationnel).

| App | Rôles app | Précisions |
|---|---|---|
| **Prospection** | `owner | admin | member | viewer` + `visibility_scope: all/own` | `viewer` = lecture seule, `own` = ne voit que ses propres prospects |
| **Notifuse** | `owner | admin | member` | Modèle simple, 1 workspace = 1 tenant |
| **Analytics** | `owner | admin | member` | Default conservateur |
| **CMS** | `owner | admin | editor | viewer` | Payload roles natifs |

**Mapping Hub → app par défaut** (au moment de l'attach-member §5.22.2) :

| `tenant_members.role` Hub | Prospection | Notifuse | Analytics | CMS |
|---|---|---|---|---|
| `owner` | `owner` | `owner` | `owner` | `owner` |
| `admin` | `admin` | `admin` | `admin` | `admin` |
| `member` | `member` (scope=`all`) | `member` | `member` | `editor` |

**App peut élever** (jamais downgrade auto) — cf §5.22.4.

### 11bis.2 Matrice des droits

> 🔥 Source de vérité unique. Toute UI ou route qui implémente une action
> doit vérifier cette matrice.

#### 11bis.2.1 Actions sur le tenant lui-même

| Action | platform_admin | tenant_owner | tenant_admin | tenant_member |
|---|---|---|---|---|
| Voir le tenant dans Hub Dashboard | ✅ | ✅ | ✅ | ✅ |
| Inviter un membre (§5.22) | ✅ | ✅ | ✅ | ❌ |
| Révoquer une invitation en attente | ✅ | ✅ | ✅ (la sienne) | ❌ |
| Retirer un membre (§5.19) | ✅ | ✅ | ✅ (sauf owner) | ❌ |
| Promouvoir membre → admin | ✅ | ✅ | ❌ | ❌ |
| Rétrograder admin → member | ✅ | ✅ | ❌ | ❌ |
| Transférer ownership (§5.16) | ✅ | ✅ (sortant) | ❌ | ❌ |
| Changer le plan / billing | ✅ | ✅ | ❌ | ❌ |
| Soft-delete le tenant (§5.8.1) | ✅ | ✅ | ❌ | ❌ |
| Restore tenant soft-deleted (§5.8.2) | ✅ | ✅ | ❌ | ❌ |
| Purger le tenant (§5.8.3) | ✅ (avec confirm slug) | ❌ | ❌ | ❌ |
| Rotate api_key (§5.15) | ✅ | ✅ | ❌ | ❌ |

**Notes** :

- `tenant_owner` peut tout faire sur son propre tenant, sauf purger
  (garde-fou Robert-only avec confirm slug).
- `tenant_admin` peut gérer les membres mais pas les changer eux-mêmes
  (un admin ne peut pas se promouvoir owner).
- Le retrait du `tenant_owner` est interdit (`cannot_remove_owner`).
  Pour récupérer un tenant orphelin → `transfer-owner` puis `remove-member`.

#### 11bis.2.2 Actions internes à une app

> Hub non-autoritatif. C'est l'app qui décide localement.

Convention recommandée par défaut (chaque app peut diverger si justifié) :

| Action interne app | App owner | App admin | App member | App viewer |
|---|---|---|---|---|
| Voir le workspace | ✅ | ✅ | ✅ | ✅ |
| Créer / éditer une ressource | ✅ | ✅ | ✅ | ❌ |
| Inviter un membre (relais P1) | ✅ | ✅ | ❌ | ❌ |
| Changer rôle d'un autre membre | ✅ | ✅ (sauf owner) | ❌ | ❌ |
| Quitter le workspace (self) | ✅ (= transfer puis quit) | ✅ | ✅ | ✅ |
| Supprimer le workspace | ✅ | ❌ | ❌ | ❌ |

**Spécificités app-level (à graver dans `<app>/docs/permissions.md`)** :

- **Prospection** : `visibility_scope = 'own'` restreint les prospects
  visibles au `member`. Croisement avec `viewer` (lecture seule).
- **Notifuse** : `admin` peut envoyer un broadcast email, `member` ne peut
  qu'envoyer transactionnel.
- **CMS** : `editor` ≠ `member`. Editor peut publier les pages. Member non.

### 11bis.3 Endpoints et vérifications d'auth

Pour chaque endpoint contractuel, la **vérification de droit** se fait
à 3 endroits dans l'ordre :

1. **Auth HTTP** (HMAC / Bearer / session) — §6
2. **Auth tenant scope** (le user a-t-il le droit sur CE tenant) — §11bis.2.1
3. **Auth app scope** (l'app a-t-elle le droit interne sur CE workspace) — §11bis.2.2

**Pattern de référence côté Hub** (Next.js Auth.js v5) :

```typescript
import { requireUser, requireTenantRole, requireAdmin } from '@/lib/auth';

export async function POST(req: Request, { params }: { params: { id: string } }) {
  // 1. Auth HTTP
  const user = await requireUser();  // 401 si pas de session

  // 2. Auth tenant scope (selon §11bis.2.1)
  const member = await requireTenantRole(user.id, params.id, ['owner', 'admin']);
  // 403 si pas owner ni admin du tenant

  // 3. Logique métier
  // ...
}
```

**Pattern de référence côté app downstream** (HMAC + auth interne) :

```typescript
import { verifyHubHmac, requireWorkspaceRole } from '@/lib/auth';

// HMAC endpoints (Hub → app) : pas de vérification de droit user — c'est
// Hub qui a déjà vérifié côté lui via §11bis.2.1.
export async function POST(req: Request) {
  await verifyHubHmac(req);  // 401 si HMAC fail
  // Confiance Hub : on suppose que Hub a déjà vérifié le droit user.
}

// User session endpoints (app self-service) : vérifie role local
export async function POST(req: Request, { params }) {
  const session = await requireSession();
  await requireWorkspaceRole(session.user.id, params.workspaceId, ['owner', 'admin']);
  // ...
}
```

### 11bis.4 Cas particuliers à graver

#### 11bis.4.1 Email mismatch dans accept invitation

Quand alice accepte une invitation envoyée à alice@x.com mais elle est
loggée Hub avec alice@perso.fr (cas OAuth Google sur compte différent
ou changement d'email) :

- Hub `/api/invitations/[token]/accept` retourne **409 `email_mismatch`** par défaut.
- L'UI peut proposer un override "Continuer avec ce compte" qui repost
  l'accept avec `?force_link=true`. Hub accepte mais log audit
  `invitation.email_overridden`.
- L'invité est alors lié au `hub_user_id` correspondant à sa session
  (pas à l'email d'origine). L'email d'invitation devient un alias visible
  pour l'inviteur, rien de plus.

#### 11bis.4.2 Quitter son propre tenant (self-remove)

Un `tenant_member` ou `tenant_admin` peut se retirer lui-même via UI
`/dashboard/team`. Hub call `POST /api/admin/tenants/<id>/remove-member`
avec `email = self.email`. Pas de garde-fou (sauf le `tenant_owner` qui
doit transférer avant — sinon 409).

#### 11bis.4.3 Reprise d'un tenant abandonné (owner inactif)

Pas de récupération automatique. Si le `tenant_owner` est inactif > 90j :
- Cron Hub log warning
- `platform_admin` (Robert) peut transférer manuellement via
  `/api/admin/tenants/<id>/transfer-owner` après vérification business.
- Pas de "self-promotion" possible côté membres restants.

#### 11bis.4.4 Plusieurs admins, qui pilote ?

Pas de hiérarchie entre admins. Tous les `tenant_admin` ont les mêmes
droits. Conflits résolus par "last write wins" sur les actions tenant.
Pour les rôles internes app, c'est `<app>` qui décide (§11bis.2.2).

### 11bis.5 Roadmap permissions futures (P2+)

| Item | Priorité | Trigger |
|---|---|---|
| Custom roles par tenant (Enterprise) | P3 | 1er prospect enterprise demande |
| Permissions granulaires par ressource (RBAC fine) | P4 | Besoin réel cross-app |
| Audit log permissions cross-app centralisé Hub | P2 | À implémenter avec webhooks app→Hub §5.18.4 |
| Délégation temporaire (impersonate via session) | P3 | Demande support Robert |
| Groupes (collections d'users) | P4 | SSO enterprise OIDC `groups` claim |

---

## 11. Onboarding d'une nouvelle app

Procédure à suivre pour intégrer une nouvelle app (Analytics, CMS, ou future) au
Hub Veridian :

### 11.1 Pré-requis côté app

- [ ] App déployée et accessible sur `<app>.app.veridian.site` (DNS Cloudflare).
- [ ] App a sa propre DB (pas de partage avec Hub ou autre app).
- [ ] App expose un endpoint `/api/health` qui retourne 200.

### 11.2 Implémenter le contrat

- [ ] Lire **intégralement** ce fichier `CONTRAT-HUB.md`.
- [ ] Implémenter les 9 endpoints obligatoires (§5) — dont
      `POST /api/sso/issue-magic-link` pour le bounce OAuth (cf. §6bis.8.3).
- [ ] Implémenter les 5 événements webhook vers Hub (§7).
- [ ] Implémenter les plans payants + 3 plans offerts obligatoires (§3).
- [ ] Rédiger `<app>/docs/features-by-plan.md` (§9).
- [ ] Ajouter test d'intégration scénario complet (§12) en CI bloquant.
- [ ] Ajouter sur `/login` les 2 boutons standardisés « Continuer avec
      Google » + « Continuer avec Microsoft » qui redirigent vers
      `app.veridian.site/login?next=<encoded_self_url>` (cf. §6bis.8.1).

### 11.3 Coordonner avec l'agent Hub

L'agent Hub doit :
- [ ] Générer le `HUB_API_SECRET` (32 bytes random).
- [ ] Stocker côté `~/credentials/.all-creds.env` + GitHub Secrets.
- [ ] Ajouter l'app dans le code client du Hub (`veridian-hub/lib/<app>/client.ts`).
- [ ] Ajouter une colonne `<app>Plan` dans `hub_app.tenants` (migration Prisma).
- [ ] Ajouter `<app>` dans la liste `app` du body `/api/tenants/start` et
      `/api/admin/tenants/[id]/plan`.
- [ ] Ajouter la carte côté dashboard `/dashboard/page.tsx`.
- [ ] Compléter la matrice de conformité §10 de ce fichier.

### 11.4 Validation

- [ ] CI app verte (avec test scénario contrat).
- [ ] Smoke E2E manuel : signup Hub → start app → provisioning → magic link →
      change plan admin → verify health.
- [ ] Documentation mise à jour dans ce contrat (§10).

### 11.5 Contrôle qualité obligatoire (RÈGLE ABSOLUE)

> 🔥 Gravé en v1.1 par Robert Brunon. **Aucune modification couverte par ce
> contrat ne va en prod sans passer ces 3 contrôles.** Si un agent ship sans
> ces contrôles, c'est faute professionnelle.

#### 11.5.1 Tests CI robustes ET actionnables manuellement

Pour chaque endpoint contrat, l'app doit avoir :

1. **Test unitaire** qui mock le HMAC + valide la logique pure (idempotence,
   transitions, validation payload).
2. **Test d'intégration** qui hit l'endpoint réel avec un Hub mock ou un Hub
   staging réel.
3. **Test E2E** qui rejoue le scénario §12 complet.

Tous les tests doivent :
- Tourner en CI bloquant sur chaque PR.
- Pouvoir tourner en **local en 1 commande** (`pnpm test`, `go test`, etc.).
- Pouvoir tourner contre **staging** via une commande explicite (`pnpm test:e2e:staging`)
  pour smoke en cas de doute prod.
- Logger en clair les hypothèses qu'ils valident (pas juste "test1 passed",
  mais "Test scénario provision idempotent — appel 2× retourne created=false").

#### 11.5.2 Smoke manuel via navigateur (Chrome MCP ou équivalent)

Avant chaque mise en prod d'une modif touchant le contrat, l'agent doit :

1. **Ouvrir un navigateur** (MCP Chrome, ou un Chrome local si l'agent tourne
   sur la machine humaine).
2. **Refaire le flow user complet** : signup Hub → click "Commencer essai" →
   ouvrir l'auto-login URL → vérifier que l'app downstream s'affiche
   correctement → faire une action sensible → vérifier que le résultat est
   cohérent avec le code modifié.
3. **Si la modif touche le lifecycle** : provoquer le state qui est concerné
   (ex: soft_delete via admin → ouvrir l'app en magic link → vérifier que
   le mode dégradé s'active correctement → vérifier que le paywall apparaît).
4. **Si la modif touche le pricing/plan** : passer le tenant en plan upgrade
   → vérifier UI + features débloquées → revenir au plan free → vérifier que
   les features sont reverrouillées.

**Sortie attendue** : screenshot ou log de session du smoke + confirmation
"flow ok, pas de régression visible". À mettre en commentaire du PR ou du
commit.

#### 11.5.3 Sanction de l'ignorance

- Modif shippée sans test CI couvrant le scope → bloque le merge automatiquement
  (Nuclear mode CI Hub, cf `CI-ARCHITECTURE.md`).
- Modif shippée sans smoke navigateur → si une régression apparaît en prod,
  c'est de la responsabilité de l'agent qui a shipé.
- Modif qui touche les §5.7-§5.11 sans bumper la matrice §10 → PR refusée par
  reviewer humain.

#### 11.5.4 Exceptions admises

Travail purement docs (modif `.md` non incluse dans path-skip CI) : pas besoin
de smoke navigateur. Test CI suffit.

Hotfix critique en prod (incident actif) : smoke peut être post-deploy, mais
DOIT être fait dans les 30 minutes suivant le ship.

---

## 12. Tests d'intégration exigés

Chaque app downstream doit avoir, en CI bloquant, un test d'intégration qui
valide le scénario complet :

```
1. provision(tenant_id=T1, owner_email=alice@test, plan=free)
   → assert created=true, api_key non-null, owner_user_id non-null

2. provision(tenant_id=T1, owner_email=alice@test) [replay]
   → assert created=false, api_key === step 1, owner_user_id === step 1

3. provision(tenant_id=T1, owner_email=bob@test) [conflit owner]
   → assert HTTP 409

4. generateMagicLink(api_key, user_email=alice@test)
   → assert magic_link et auto_login_url non-null
   → assert expires_at > now + 30s

5. health(tenant_id=T1)
   → assert magic_link_capable=true
   → assert owner_attached=true
   → assert owner_email=alice@test
   → assert plan=free

6. update-plan(tenant_id=T1, plan=pro, plan_source=stripe)
   → health → assert plan=pro

7. update-plan(tenant_id=T1, plan=lifetime_site_vitrine, plan_source=lifetime_site_vitrine)
   → health → assert plan=lifetime_site_vitrine

8. update-plan(tenant_id=T1, plan=free, plan_source=stripe) [test immunité]
   → assert HTTP 409 (un plan_source=lifetime_* immune les downgrades Stripe)
   → health → assert plan toujours lifetime_site_vitrine

9. update-plan(tenant_id=T1, plan=free, plan_source=manual) [test override admin]
   → assert HTTP 200
   → health → assert plan=free

10. suspend(tenant_id=T1, reason=test)
    → health → assert status=suspended

11. resume(tenant_id=T1)
    → health → assert status=active

12. attach-owner(tenant_id=T1, owner_email=charlie@test)
    → already_attached=false, role=owner
    → health → members_count=2

13. attach-owner(tenant_id=T1, owner_email=charlie@test) [replay]
    → already_attached=true (idempotence)

14. soft-delete(tenant_id=T1, reason=test)
    → assert HTTP 200, purge_eligible_at = now + SOFT_DELETE_GRACE_DAYS
    → health → assert status=soft_deleted

15. GET /api/<resource> [en tant qu'user alice via magic link]
    → assert SENSITIVE_FIELDS obfusqués côté serveur (33% clear + bullets)

16. POST /api/<resource> écriture [en tant qu'user]
    → assert HTTP 402 + body { error: "tenant_paywall", upgrade_url }

17. webhook tenant.touched émis par l'app (simulation magic link consumed)
    → assert Hub repousse purge_eligible_at de TOUCH_RESET_DAYS

18. webhook tenant.touched émis 2× dans la même heure
    → assert debounce — la 2e n'est pas comptabilisée

19. purge(tenant_id=T1, confirm_slug=wrong)
    → assert HTTP 400 ou 409 (slug mismatch)

20. purge(tenant_id=T1, confirm_slug=correct) ALORS QUE soft_deleted_at < 30j
    → assert HTTP 409 { error: "tenant_not_purge_eligible" }

21. [admin "force" tenant à purge_eligible en avançant l'horloge ou via fixture]
    purge(tenant_id=T1, confirm_slug=correct, reason="test cleanup")
    → assert HTTP 200, rows_deleted détaillé
    → health → 404 (tenant n'existe plus côté app)

22. restore(tenant_id=T2 différent, en soft_deleted depuis 10j)
    → assert HTTP 200, new_status=suspended
    → health → assert status=suspended (PAS active — admin doit resume manuellement)
```

**Localisation suggérée du test** :
- Notifuse : `tests/integration/hub_contract_test.go`
- Prospection : `__tests__/integration/hub-contract.test.ts`
- Analytics / CMS / futurs : équivalent dans leur stack

**Le test doit pouvoir tourner contre l'app déployée en staging** (HUB_API_SECRET
de staging) pour permettre des E2E réels en plus des unit tests.

**Format de sortie obligatoire** : chaque étape log explicitement
`STEP N: <description> → ASSERTION: <expected> → RESULT: <actual> ✓` pour
qu'un agent qui debug puisse savoir où le scénario s'est cassé.

---

## 13. Observabilité et logs standards

> 🔥 Gravé en v1.1. Toutes les apps doivent émettre ces logs/metrics pour que
> le Hub puisse débugger les flows cross-app.

### 13.1 Logs structurés (JSON)

Chaque app downstream doit émettre des logs JSON structurés (pas du texte
libre) pour toutes les routes contrat. Format obligatoire :

```json
{
  "ts": "ISO8601",
  "level": "info|warn|error",
  "service": "<app>",
  "route": "/api/tenants/provision",
  "method": "POST",
  "tenant_id": "string (si applicable)",
  "request_id": "string (UUID v4 généré par middleware)",
  "duration_ms": 42,
  "status": 200,
  "hub_request_signature_prefix": "string (8 premiers chars HMAC signature, debug)",
  "msg": "Tenant provisioned successfully"
}
```

**Champs obligatoires** : `ts`, `level`, `service`, `route`, `tenant_id`,
`request_id`.

### 13.2 Metrics Prometheus (recommandées)

Chaque app expose `/metrics` Prometheus avec :

| Metric | Type | Labels | Description |
|---|---|---|---|
| `veridian_contract_request_duration_ms` | histogram | route, status | Latence par endpoint contrat |
| `veridian_contract_request_total` | counter | route, status, error_code | Compteur de requêtes par endpoint contrat |
| `veridian_lifecycle_tenants_total` | gauge | status | Nombre de tenants par status (active/suspended/soft_deleted/...) |
| `veridian_paywall_displayed_total` | counter | reason | Compteur d'affichages paywall par raison |
| `veridian_touch_events_emitted_total` | counter | debounced | Compteur de tenant.touched émis (et débouncés) |

### 13.3 Tracing (futur)

Roadmap v2 : propagation `traceparent` W3C entre Hub et apps pour suivre un
flow user complet (signup → provision → magic link → app session) dans Grafana
Tempo.

### 13.4 Alertes minimales obligatoires

Chaque app doit configurer ces alertes (Grafana ou équivalent) :

- Endpoint contrat down > 5min → page Robert.
- Taux d'erreur HMAC > 5 % sur 10min → page Robert (probable rotation secret
  cassée).
- Tenant.touched non émis pendant 24h alors qu'un tenant soft_deleted existe
  → warning (anomalie potentielle).
- Purge appelée → notification (jamais bloquant, mais audit).

---

## 14. Versionnement et évolution

### 14.1 Politique de versionning

- **Ajout de champs response** : OK sans bump (le Hub fait optional chaining).
- **Ajout d'endpoints obligatoires** : bump minor (v1.1, v1.2...). Délai de
  grâce 2 semaines pour compliance.
- **Breaking change endpoint existant** : bump major (v2) + endpoints `/api/v2/...`
  en parallèle pendant 1 mois. Le Hub bascule progressivement avec feature flag.
- **Suppression d'endpoint** : 3 mois de préavis + path `/api/v1/...` deprecated.

### 14.2 Process d'évolution

1. Un agent (Hub ou app) propose un changement via PR sur ce fichier
   `CONTRAT-HUB.md`.
2. Brief à Robert avec impact business + technique.
3. Validation Robert → merge sur main.
4. Tickets automatiquement déposés dans `<app>/todo/` pour chaque app impactée.
5. Suivi de compliance dans §10 de ce fichier.

### 14.3 Compatibilité backward

Aucune app downstream ne PEUT casser un comportement décrit dans une version
précédente sans :
- Bumper la version major (v2 endpoints en parallèle).
- Coordonner explicitement avec l'agent Hub.
- Donner 1 mois minimum pour la bascule.

### 14.4 Concurrent modification (optimistic locking)

> 🔥 Gravé en v1.2. Évite les race conditions quand Stripe webhook et admin
> humain arrivent en même temps sur un même tenant.

#### 14.4.1 Pattern obligatoire côté apps

Chaque app downstream qui stocke un état tenant (plan, deleted_at, etc.) DOIT
inclure une colonne `version INT NOT NULL DEFAULT 1` sur sa table tenant.

#### 14.4.2 Header `If-Match` pour les mutations

Pour les endpoints `update-plan`, `soft-delete`, `restore`, `rotate-api-key`,
`transfer-owner`, l'app DOIT accepter (et le Hub DOIT envoyer) un header :

```
If-Match: <integer version>
```

L'app vérifie : `WHERE id = ? AND version = ?`. Si match, UPDATE + `version = version + 1`.

#### 14.4.3 Conflict response

Si la version courante en DB ne matche pas le `If-Match` :

```
HTTP 412 Precondition Failed
{
  "error": "version_conflict",
  "current_version": 7,
  "supplied_version": 6
}
```

#### 14.4.4 Default conservateur si Hub ne fournit pas `If-Match`

Si Hub n'envoie pas `If-Match` (transition v1.1 → v1.2) :
- L'app applique la mutation **last-write-wins** (comportement v1.1).
- Logger un warning observable : `WARN: mutation without If-Match, race risk`.
- Émettre webhook `tenant.unversioned_mutation` vers Hub (cf §13 pour metrics).

#### 14.4.5 Hub : politique de retry sur 412

Si Hub reçoit 412 d'une app : il **relit** l'état actuel (via `health` ou
`usage-summary`), reconsidère sa décision (la mutation est-elle encore
souhaitable ?), puis retente avec le nouveau `If-Match`. Maximum 3 retries.

---

## 15. Roadmap angles morts identifiés

> 🔥 Gravé en v1.2. Ces zones sont **connues comme à traiter** mais pas
> entièrement spécifiées dans le contrat. Un agent qui les rencontre DOIT
> ouvrir un ticket `veridian-hub/todo/2026-XX-XX-<topic>.md` plutôt que
> d'inventer une solution silencieuse.

### 15.1 GDPR export user data (P1)

Un user EU peut demander l'export de toutes ses données cross-app. Hub doit
agréger.

**Spec préliminaire** :
- `GET /api/users/{hub_user_id}/gdpr-export` côté Hub.
- Hub appelle `GET /api/tenants/{id}/gdpr-export` sur chaque app downstream
  pour récupérer la data du tenant.
- Hub agrège dans un ZIP signed URL valide 24h.

**Default v1.2** : pas implémenté. Si une demande GDPR arrive, action manuelle
SQL côté chaque app. Tracker dans ticket dédié quand le premier cas arrive.

### 15.2 Rate limiting Hub → app (P2)

Le Hub peut burst sur une app downstream (ex: re-propagation massive après
incident).

**Spec préliminaire** :
- App downstream limite à **20 req/s par signature HMAC source** (= par
  HUB_API_SECRET).
- Au-delà → 429 `rate_limited` avec `Retry-After` header.
- Hub respecte un budget global de **100 req/s vers chaque app**.

**Default v1.2** : pas de rate limit côté apps. Hub ne burst pas (max 1 call
en parallèle par tenant). Acceptable tant que < 100 tenants. À implémenter
quand on passera 500 tenants ou première dégradation observable.

### 15.3 Backup et disaster recovery (P2)

Le contrat n'impose pas RPO/RTO mais recommande :

- Backup quotidien automatique de la DB de chaque app.
- Rétention 30j minimum.
- Test de restauration trimestriel.

**Default v1.2** : à charge de l'infra (`veridian-infra/`). Pas de check
automatique côté contrat. Tracker en todo infra.

### 15.4 Audit log cross-app centralisé (P2)

Chaque app a son audit log local. Le Hub a le sien. Pour faire de
l'investigation cross-app ("qu'a fait ce user partout dans Veridian le
2026-03-15 ?"), il faut agréger.

**Spec préliminaire** :
- Chaque app expose `GET /api/audit-log?tenant_id=X&from=...&to=...` (HMAC Hub).
- Hub agrège dans `/dashboard/admin/audit?user_email=X` (réservé Tailscale §8.6).

**Default v1.2** : pas implémenté. Investigation = SSH + grep dans les logs
JSON structurés (§13.1).

### 15.5 Synthetic monitoring user flow (P2)

Test automatique périodique : signup → start app → magic link → action →
logout. Pour détecter une régression avant que le user.

**Default v1.2** : pas configuré. Smoke manuel (§11.5.2) à chaque ship suffit
en early-stage. À ajouter en cron Playwright headless quand on aura > 50
tenants actifs.

### 15.6 SSO Hub → app (remplacer magic link) (P3)

Roadmap v2. Migrer de magic-link consumable (1×) vers OIDC stateless (token
JWT signé par Hub, app vérifie signature). Économise 1 round-trip.

**Default v1.2** : magic link only. Acceptable jusqu'à ~1000 sessions/jour.

### 15.7 Multi-membre par tenant côté Hub (P2)

Aujourd'hui le Hub voit 1 user owner par tenant. Mais l'app downstream peut
avoir N membres (via invites côté app, hors Hub).

**Spec préliminaire** :
- Hub expose `POST /api/admin/tenants/{id}/invite-member { email, role }`.
- Hub appelle `attach-owner` sur l'app avec le role demandé.
- L'app envoie un magic link au nouvel email.

**Default v1.2** : l'app gère ses propres invites internes. Hub ne les voit
pas. Acceptable tant que les apps font confiance à leur propre vue membres.

### 15.8 Hub down — comportement apps (P3)

Si Hub crash :
- Apps continuent de servir les requêtes user (magic link consumed, sessions
  valides via JWT signé app-locale).
- Webhooks app→Hub stockés en queue locale avec retry exponentiel.
- Si Hub > 1h down : alerte Grafana côté infra.

**Default v1.2** : pattern décrit ici. Pas de dead letter queue formelle —
chaque app retry indéfiniment avec backoff plafond 1h.

---

## 16. Changements

### v1.11 — 2026-11-29 (tout ouvert, `provisionne_max`, VER-279)

- **Décision de Robert du 29/11** (vérifiée par la parente dans la transcription) : « je veux pas que ce sois ça. tout doit etre
  natif et ouvert completement quand je créer un compte ou que tu m'aide a le faire via le cli si je demande de provisionner un
  compte c'est qu'il doit etre en max et les curieux que je ne connais pas doivent avoir tout dans la limite du freemium ».
- Plan offert `provisionne_max` (§3.3) ; apps réservées ouvertes par défaut, CMS excepté (§11, point 5) ; plan `free` noté pour
  chaque curieux (§5, Analytics et CRM) ; connexions extérieures ouvertes par défaut (`CONNECTEURS.md`). Levées : « aucun plan par
  défaut » (22/11), accès Academy à la main (22/11), connexions fermées par défaut (25/11).

### v1.10 — 2026-11-29 (le Hub fournisseur OIDC)

- **Décision de Robert du 29/11** (vérifiée par la parente dans la transcription de la session ODH) : « on veut tout de suite être dans les clous et utiliser des choses standards […] Il y a même du silent login […] c'est exactement ce que nous voulons. Et ça nous évite d'avoir quelque chose de non standard qui plus tard pourrait nous embêter. J'ai l'impression que ça ressemble à de la dette technique. » et « je veux que 2 possibilités ».
  La règle de v1.8 « pas d'OIDC » est **levée** : le Hub devient fournisseur OpenID Connect (VER-275, `oidc-provider`),
  avec discovery, code + PKCE, `prompt=none`, déconnexion back-channel et `sub` = `hub_user_id`. Deux possibilités pour
  une app : l'OIDC du Hub, ou le rebond (§6bis.8) jusqu'à son passage. Détail : `SAAS-STANDARDS.md` §1.2.
- **Écran (Robert, 29/11)** : « on devrait juste avoir, comme tous les autres, une option de connexion, se connecter avec SSO. Comme ça, si un client qui a une organisation décide de configurer autrement son SSO, il n'y aurait pas de 4e bouton […] Si c'est Veridian qui gère le SSO, on passe par Veridian. Si c'est un autre fournisseur tiers, dans ce cas-là, l'organisation fonctionne avec ce fournisseur tiers. » Chez chaque app, un seul bouton « Se connecter » qui ouvre l'OIDC du Hub ; au Hub,
  l'adresse d'abord, le domaine choisit la porte (`/api/auth/methode` : fournisseur de l'organisation, sinon connexion
  Veridian) ; session ouverte : `prompt=none`, aucun écran. Détail : `docs/OIDC-FOURNISSEUR.md`.
- **§6bis.8.0.1** : le rebond silencieux maison (point 1) est **annulé**, la connexion silencieuse viendra par
  `prompt=none`. Le point 2 (porte locale dite par le Hub, `POST /api/apps/porte-locale`) reste valable.

### v1.9 — 2026-11-07 (parcours d'identité tenu et mesuré)

- **§6bis.8.0 réécrit** : `authAt` sur toute session fabriquée (Auth.js, One Tap, MFA, impersonation), révocation
  jamais sur `iat`, anti-boucle par app (3e essai rendu à l'app, 4e arrêt), `AUTH_SECRET` (ce qu'il coupe et ce qu'il ne
  coupe pas), preuve récente, tests de contrat que chaque app doit avoir, mesure (garde, batterie, sonde, `hub reconcile`).
- **§3.8** : la preuve d'adresse est liée à l'adresse ; un fournisseur OAuth ne relie jamais un compte existant sur une
  adresse non attestée ; Microsoft inactif en prod.
- **§6bis.8.2** : le cookie `next` dure 10 min (la spec disait 5).
- **Nouveau** : `PARCOURS-IDENTITE.md` (chaque parcours, sa preuve, ce qui est accepté ou en écart).
- **Écarts connus, non corrigés** : retrait de membre sans `remove-member` (§5.19), un seul cookie `next` pour deux
  onglets, pas d'anti-bot à l'inscription, `impersonatedBy` sans identité d'admin.

### v1.8 — 2026-11-06 (identité sans base commune)

- **Décision gravée** : une base par app, identité portée par le Hub, pas d'OIDC (**levée le 29/11 par Robert, v1.10**).
  Détail dans `SAAS-STANDARDS.md` §1.1 et §1.2.
- **§3.8 nouveau** : le Hub est la seule source de vérité des utilisateurs, et aucun
  lien vers une app sans adresse prouvée. Mesuré le 06/11 avant correctif : un compte
  jamais prouvé obtenait un lien d'auto-login.
- **§3.7** : `hub_user_id` est `users.supabase_user_id`, jamais `users.id`.
- **§6bis.8.2** : le regex de la whitelist accepte enfin les hôtes réels
  `<app>.app.veridian.site`. Avant, le rebond les ignorait tous en silence.
- **§6bis.8.6** : une nouvelle app doit être déclarée dans `APP_ENV_MAP`. Twenty y
  figure sous la clé `crm`, inactive tant que `CRM_API_URL` et `CRM_HUB_API_SECRET`
  ne sont pas posées.
- **CMS** : sort de `hub reconcile` et de la discovery. Il reste à part et s'éteint
  peu à peu.
- **Dette ouverte, §5.2** : le Hub ne pousse toujours pas `update-plan` vers
  Prospection, ni depuis Stripe, ni depuis `hub plan`, alors que l'endpoint existe.
  Blocage : seuls 10 tenants sur 40 ont le même id des deux côtés, et le Hub ne
  connaît pas l'id de tenant Prospection. Il manque `tenant_id` dans la réponse de
  `GET /api/users/by-email` côté Prospection.

### v1.7 — 2026-05-22 (extraction billing)

Sprint cleanup Hub — découpage du contrat monolithique par préoccupation.

**Billing extrait vers `CONTRAT-BILLING.md` v2.0** :

- La partie **billing** du contrat est extraite dans un fichier dédié
  `docs/CONTRAT-BILLING.md` v2.0 (symlink racine
  `veridian-platform/CONTRAT-BILLING.md`). Ticket
  `todo/2026-05-22-extraire-contrat-billing.md`.
- **§7.4 Stripe → Hub → apps** : contenu remplacé par un pointeur court
  vers `CONTRAT-BILLING.md` §2/§3/§5/§6. La chaîne billing complète
  (frontière Stripe unidirectionnelle, payload `update-plan` v2, dunning,
  réconciliation POLL) y est gravée.
- **§5.2 `update-plan`** : spec détaillée du payload remplacée par un
  pointeur vers `CONTRAT-BILLING.md` §3 (payload v2 versionné,
  `contract_version: "2.0"`, enum `plan` fermé, enum `plan_source` à 4
  valeurs `stripe | stripe_trial | grant_manual | downgrade_auto`).
- **§3.3 plans offerts** : le **catalogue** des plans offerts reste ici ;
  le **mécanisme billing** de l'immunité Stripe (porté par
  `plan_source=grant_manual`) renvoie à `CONTRAT-BILLING.md` §3.3/§3.4.
- **§8bis trial state machine** : l'**implémentation Hub-interne** (schéma
  SQL `tenant_trials`, cron tick, décisions figées) reste ici ;
  l'**interface billing cross-app** du trial renvoie à
  `CONTRAT-BILLING.md` §7.
- **§1.4bis** : pointeur de cohérence ajouté vers `CONTRAT-BILLING.md`
  §4.2 (fail-open billing).
- Aucune ancre `§x.y` du contrat Hub n'a changé — les titres de section
  sont conservés, seul le corps billing est remplacé par des pointeurs.
  Les références en prose (`§3.3`, `§5.2`, `§5.9`, `§7.4`, `§1.4bis`) des
  tickets cross-app restent valides.

**À venir** (hors périmètre de ce sprint) : extraction d'un
`CONTRAT-AUTH.md` (OAuth, sessions, magic links, identité user). Le reste
(provisioning, lifecycle non-billing, webhooks génériques, multi-membre,
permissions) reste dans ce contrat.

### v1.6 — 2026-05-22

Sprint cleanup Hub. Trois mises à jour documentaires.

**Nouveau** :

- **§1.4bis Billing résilience niveau 1** : grave le mécanisme
  `last_hub_sync_at` livré côté Notifuse (lot H). Complète §1.4 — l'app
  mesure la fraîcheur du push Hub→app et dégrade en 3 phases
  Fresh (<24h) / Stale (24-72h) / Dead (>72h). Code erreur partagé
  `hub_sync_dead` (`503` + `Retry-After: 3600`). Pattern réplicable
  Prospection / Analytics / CMS. Niveau 2 (Stripe direct check côté app)
  explicitement déprorisé par Robert — trigger à 10+ clients payants.

**Mises à jour matrice de conformité (§10)** :

- §10.1 Endpoints downstream : Analytics passe de `❌` à `✅` sur
  `provision` (§5.1), `attach-owner` (§5.3) et `health` (§5.5) — socle
  livré par le ticket B3 du giga-sprint 2026-05-22
  (`veridian-analytics-engine`, 42 tests verts). Score Analytics
  `0/22 → 3/22 = 14 %`.
- §10.4 Auth & sécurité : Analytics passe à `✅` sur HMAC standard,
  anti-replay 5min, comparaison temps constant, pas de password user en DB,
  SKIP_HMAC bloqué prod/staging. Magic link et legacy HMAC restent `—`
  (pas d'auth user côté bridge, voir tickets S3).

**Compagnon migré** :

- `SAAS-STANDARDS.md` (patterns cross-app — DB, auth, rôles, audit log,
  soft delete, checklist d'audit) migré de `veridian-infra/docs/saas-standards.md`
  vers `veridian-hub/docs/` (le Hub est le centre des docs partagées,
  décision Robert 2026-05-21). Pointeur en-tête mis à jour. Recouvrement
  partiel avec ce contrat assumé — les deux docs restent maintenus.

**Inchangé depuis v1.5** : §1.1-§1.4, §2-§9, §10.2-§10.11, §11-§15.
Structure générale préservée.

### v1.5+ — 2026-05-21 (trial state machine)

**Nouveau** :

- **§8bis Trial state machine cross-app** : gravé. Table
  `hub_app.tenant_trials` + cron `/api/cron/trial-tick` (toutes les 30 min)
  + handler webhook `tenant.activity_threshold_reached` qui crée le state
  `eligible`. Machine d'états eligible (48h) → trial_active (15j) →
  expired / converted. 1 trial par couple (tenant_id, app) lifetime, pas
  de re-trial. Constantes business figées dans `lib/trial/constants.ts`.

### v1.5 — 2026-05-21 (soir)

Suite à l'audit cohérence et au feedback Robert "couvre les angles morts +
ajoute la gestion des droits, simplifie où c'est redondant".

**Refactor cohérence** :

- **§5.18.2 [DÉPRÉCIÉ]** : l'endpoint admin Hub `/api/admin/tenants/<id>/invite-member`
  est officiellement déprécié. Doublon historique avec §5.22 (P1 invitation
  livré côté Hub). Toute invitation passe désormais par `/api/invitations/create`
  (§5.22.6 + API-REF §INV-CREATE). Le quota seats reste géré dans §5.21 (source
  unique).
- **§5.22.5 réécrit** : tableau clair des 3 endpoints membre actifs cross-app
  (`attach-member` workspace-level, `sync-member` tenant-level admin/migration,
  webhook `member_role_changed`). Règles de choix gravées. Plus de
  confusion "qui appelle quoi quand".

**Angles morts comblés** :

- **§6bis.6 État SSO mis à jour** : Prospection couche 1 passe à ✅ (Supabase
  nettoyé 2026-05-19, HMAC standard livré). Couche 3 magic-link app ✅
  également côté Prospection post-cleanup.
- **§6bis.7 nouveau : Logout cross-app + scope cookie staging/prod**.
  Grave le modèle "logout local" (standard SaaS B2B). Cookie scope
  obligatoire `.staging.veridian.site` en staging pour éviter la fuite
  de session vers la prod.
- **§7.1 webhooks app→Hub** : ajoute `tenant.member_role_changed`,
  `tenant.member_added`, `tenant.member_removed` (cohérence avec
  §5.18.4 et §5.21).

**Nouveautés**:

- **§11bis nouveau : Permissions et droits utilisateur cross-app**. Source
  de vérité unique. Grave 3 niveaux (plateforme / tenant / workspace),
  matrice des droits par action (qui peut inviter, qui peut promouvoir,
  qui peut transférer ownership, etc.), pattern de vérification d'auth
  côté Hub et côté app, cas particuliers (email mismatch, self-remove,
  tenant abandonné, plusieurs admins), roadmap P2+ (custom roles enterprise,
  RBAC fine, audit log centralisé, délégation impersonate, groupes).

**Simplification** :

- **§8.8 allégé** : pattern général de migration douce gravé en
  ~10 lignes au lieu de 35. Bumps en cours listés (1.2→1.3, 1.3→1.4,
  1.4→1.5 sans data migration).

**Décision SSO entreprise** :

- Pas pour maintenant. Le ticket P5 `2026-05-20-sso-entreprise-on-demand.md`
  reste dormant. Trigger : prospect entreprise concret en cycle de vente.
  La couche 2 SSO Veridian maison (§6bis.2) reste pertinente et sera
  livrée en sprint dédié (non bloquant pour le P1 invitation actuel).

**Inchangé depuis v1.4** : §1.1-§1.4, §2, §3.1-§3.7, §4.1-§4.5, §5.1-§5.17
inclus, §5.18.1, §5.18.3, §5.18.4, §5.19-§5.22 inclus, §6, §6bis.1-§6bis.5,
§7.2-§7.4, §8.1-§8.7, §8.9, §9, §10 (matrice mise à jour en v1.4), §11
inchangé, §12-§15. Structure générale préservée.

### v1.4 — 2026-05-21

Suite brainstorm Robert sur sync workspace cross-app et conformité réelle
(audit exhaustif des 3 repos Hub + Notifuse + Prospection).

**Vision définitive gravée** :

- **§1.4 Hub source de vérité + résilience apps** : règle fondamentale. Hub
  central mais **jamais SPOF en lecture**. Chaque app downstream doit pouvoir
  continuer si Hub down (cache plan 5min, lookup membres 100% local, magic
  link déjà émis reste valide, login local). Anti-pattern interdit : call
  Hub synchrone dans hot path user.

- **§3.7 Modèle d'identité user cross-app** : email = clé canonique de
  jointure ; `hub_user_id` = colonne **nullable** ajoutée côté chaque app
  (jamais PK). Backfill au premier contact. Pas de migration destructive.
  Source de vérité unique pour identifier un humain = `hub_app.users.id`,
  mais chaque app garde son `users.id` local.

- **§4.4 Cycle de vie d'un membre** : 2 manières exclusives de devenir
  membre d'une app — owner (click "Commencer" depuis SON dashboard) OU
  invité (P1 invitation accepté). Signup Hub ne crée AUCUN tenant ni
  membership (cohérent avec §2 provision on-demand). Accepter une
  invitation NE crée PAS de tenant solo pour l'invité.

- **§4.5 Articulation freemium personnel ↔ membre chez autrui** : un user
  humain peut combiner 0..1 tenant owner par app + 0..N memberships
  invité dans des tenants tiers. Flow exemple Alice/Bob détaillé. Quota
  seats compte uniquement les members du tenant payeur.

- **§5.22 Invitation cross-app workspace-level** : grave le P1 invitation
  Hub livré 2026-05-21 (5/9 étapes). Nouvel endpoint app `POST
  /api/veridian/workspaces/<id>/attach-member` (workspace-level, distinct
  du `sync-member` tenant-level §5.18.3). Détaille comportement obligatoire :
  résolution user, lookup workspace, idempotence stricte sans écrasement
  de rôle local, audit log, génération `login_url`. §5.22.4 grave la règle
  "JAMAIS écraser un rôle local existant" — admin app garde le contrôle
  souverain. §5.22.5 articule §5.18 (admin push) et §5.22 (self-service
  user-side) — les 2 coexistent.

**Mises à jour matrice de conformité (§10)** :

- §10.1 Endpoints downstream : passe de 12 à 22 lignes (ajoute touch, limits,
  sync-member, remove/restore-member, freeze/unfreeze-members, attach-member,
  users/by-email). Scores réels après audit : Notifuse 59 %, Prospection 59 %.
  Beaucoup de ⚠️ partiel v1.3 sont en réalité ✅ (audit cross-app exhaustif).
- §10.4 Auth & sécurité : Prospection passe à ✅ sur HMAC standard (livré 2026-05-19).
- §10.11 nouvelle : audit P1 invitation Hub par composant.

**Compagnon technique nouveau** :

- `CONTRAT-HUB-API-REF.md` (racine polyrepo + miroir `veridian-hub/docs/`) :
  référence exhaustive endpoint par endpoint avec schemas request/response,
  codes d'erreur, exemples curl, tests obligatoires. Le contrat ici garde
  vision + invariants ; l'API-REF garde la technique pure.

**Inchangé depuis v1.3** : §1.1-§1.3, §2, §3.1-§3.6, §4.1-§4.3, §5.1-§5.21
inclus, §6, §6bis, §7, §8, §9, §11-§15. La structure générale du contrat
est préservée.

### v1.3 — 2026-05-19

Suite brainstorm Robert sur SSO multi-membre cross-app et apps client_only.

**Décisions business gravées** :

- §3.5 Multi-membre = feature payante. Free=1 seat solo, Pro=5 seats,
  Business=25 seats. Cross-app (1 membre voit toutes les apps souscrites).
- §3.6 Apps `self_serve` (Notifuse, Prospection) vs `client_only` (Analytics,
  CMS — réservées aux clients sites vitrines via lifetime_site_vitrine).

**Archi Option C — modèle hybride multi-membre** :

- §5.18 `POST /api/admin/tenants/<id>/invite-member` côté Hub : check quota
  seats, crée invitation Hub avec magic link, propage HMAC à chaque app via
  `POST /api/tenants/<id>/sync-member`.
- §5.18.3 `POST /api/tenants/<id>/sync-member` côté apps : crée user local +
  ajoute au workspace avec rôle par défaut. Idempotent. Additif uniquement.
- §5.18.4 Webhook `tenant.member_role_changed` app→Hub : informationnel pour
  audit cross-app, Hub NON-autoritatif sur les rôles internes app.
- §5.19 `POST /api/admin/tenants/<id>/remove-member` + propagation `POST
  /api/tenants/<id>/remove-member` aux apps (soft delete local).
- §5.20 `POST /api/admin/tenants/<id>/restore-member` pour annuler retrait
  par erreur.
- §5.21 Seat overage : politique soft warning 7j (pas refus dur, pas overage
  facturable). Email J+0, J+3, J+6. À J+7 si non résolu : freeze des
  derniers invités en lecture seule via webhook `tenant.member_frozen` /
  `tenant.member_unfrozen` après upgrade.

**Refonte Hub Dashboard** :

- §8.9 Logique 3 états : Active visible / Shadow grisée / (Cachée non utilisé).
- §8.9.2 Modal explicative au click shadow → CTA "Voir les sites Veridian"
  vers `https://veridian.site/sites`.
- §8.9.4 Exception : tenants `lifetime_site_vitrine` voient Analytics + CMS
  comme des apps actives normales.

**Migration des données existantes** :

- §10.9 Prospection backfille `hub_app.tenant_members` depuis ses
  `workspace_members` au prochain deploy v1.3 (migration douce). Notifuse
  pareil pour `user_workspaces`.

**Inchangé depuis v1.2** : §1-§2, §3.1-§3.4, §4, §5.1-§5.17, §6, §7,
§8.1-§8.8, §9, §11-§15.

### v1.2 — 2026-05-18 (soir)

**Comble les 15 angles morts identifiés par audit "agent qui débarque frais"** :

- §5.12 Lookup user data (`GET /api/users/<id>` côté Hub + cache obligatoire app).
- §5.13 Localisation : default `fr`, champ `metadata.locale` au provision.
- §5.14 Lookup runtime du plan + pattern enforcement + désync recovery.
- §5.15 Rotation api_key (`rotate-api-key` avec overlap 5min).
- §5.16 Transfer ownership atomique (`transfer-owner`).
- §5.17 Quotas exposés au provision (override hardcoded local).
- §7.4 **Stripe → Hub → apps** chaîne billing complète (le trou béant de v1.1) :
  mapping events Stripe, propagation synchrone, retry 3×, immunité plans
  offerts, recovery désync.
- §8.8 Migration tenants existants : script idempotent obligatoire au déploiement
  v1.x, rattrapage automatique côté Hub si app skip.
- §14.4 **Concurrent modification** : optimistic locking via header `If-Match`
  + version int. Évite race conditions Stripe webhook vs admin humain.
- §15 **Roadmap angles morts identifiés** : 8 sujets connus comme à traiter
  (GDPR export, rate limit, DR, audit cross-app, synthetic monitoring, SSO
  OIDC, multi-membre, Hub-down resilience). Defaults conservateurs documentés
  pour chaque, agents savent quand ouvrir un ticket plutôt que d'inventer.

**Règle nouvelle gravée en en-tête** :

> 🔥 Responsabilité agent : implémenter "à l'arrache parce que pas spécifié"
> = faute professionnelle. Soit ticket dans `veridian-hub/todo/`, soit
> documentation explicite de l'écart dans le PR.

**Inchangé depuis v1.1** : §1-§4, §5.1-§5.11, §6.1-§6.6, §7.1-§7.3, §8.1-§8.7,
§9-§13, §14.1-§14.3.

### v1.1 — 2026-05-18 (après-midi)

**Ajouts majeurs** (suite brainstorm avec Robert sur lifecycle + paywall) :

- §5.7 **Cycle de vie tenant** : machine à états explicite avec transitions
  légales (table). Aucune purge auto, "revient = repousse" via touch.
- §5.8 **5 endpoints lifecycle** : soft-delete, restore, purge, webhook
  tenant.touched, usage-summary. Remplace le `DELETE /api/tenants/{id}` ambigu
  de v1.
- §5.9 **Mode dégradé paywall obfusqué cross-app** : pattern Prospection
  généralisé. Obfuscation côté serveur, paywall modale standard, plans offerts
  immune.
- §5.10 **Format d'erreurs standardisé** : table de 20 codes machine-readable
  cross-app.
- §5.11 **Header `Idempotency-Key`** : spec figée pour provision, update-plan,
  soft-delete, restore, purge.
- §6.5 **Convention env vars staging/prod** : suite au bug
  `NOTIFUSE_HUB_API_SECRET_STAGING` désynchro découvert le 2026-05-18.
- §6.6 **Mode dev local `SKIP_HMAC`** : permet dev local rapide sans monter
  un faux Hub HMAC. Garde au boot interdit en prod/staging.
- §8.5 **Admin lifecycle panel** : page `/dashboard/admin/lifecycle` côté Hub
  avec vue agrégée, vue détail, action "Purger maintenant" avec confirm slug.
- §8.6 **Restriction réseau admin (Tailscale)** : middleware IP filter sur
  `/admin/*` et `/api/admin/*`, double protection avec Auth.js admin.
- §8.7 **Config lifecycle ENV Hub** : variables `SOFT_DELETE_GRACE_DAYS`,
  `TOUCH_RESET_DAYS`, `TOUCH_DEBOUNCE_HOURS`, etc. avec defaults
  conservateurs. Path d'évolution vers per-plan/per-tenant.
- §11.5 **Contrôle qualité obligatoire (RÈGLE ABSOLUE)** : tests CI robustes
  + smoke navigateur obligatoire avant prod sur toute modif touchant le
  contrat. Posé par Robert.
- §12 **Tests scénario étendus** : ajout 9 étapes (14-22) couvrant
  soft-delete, paywall obfuscation, touch, purge avec garde-fous.
- §13 **Observabilité et logs standards** : logs JSON structurés obligatoires
  + metrics Prometheus + alertes minimales.

**Révisions** :

- §7.1 webhooks app→Hub : ajout `tenant.touched`, `tenant.soft_deleted`,
  `tenant.purged` (remplace `tenant.deleted` ambigu).
- §8 renommé "Pilotage des plans + lifecycle".
- En-tête : règle absolue contrôle qualité ajoutée.

**Inchangé depuis v1** : §1-§4, §5.1-§5.6, §6.1-§6.4, §7.2-§7.3, §8.1-§8.4,
§9, §10, §11.1-§11.4, §14 (renuméroté).

### v1 — 2026-05-18 (matin)

- Initial. Récupère et grave le contrat précédemment dans
  `veridian-hub/todo/integrations/README.md`.
- Ajout §3 (matrice plans cross-app avec plans offerts typés).
- Ajout §4 (flow signup utilisateur post-bascule on-demand).
- Ajout §5.2 (`POST /api/tenants/update-plan` obligatoire).
- Ajout §8 (pilotage admin des plans, endpoints livrés).
- Ajout §9 (template features-by-plan par app).
- Ajout §10 (matrice de conformité).
- Ajout §11 (procédure onboarding nouvelle app).
- Ajout test scénario 6-9 dans §12 (immunité plans offerts vs Stripe).
