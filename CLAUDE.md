# Hub SaaS Veridian

> ## 🔴 Règle d'or Veridian — zéro contournement (gravée Robert 2026-06-10)
> **Interdit absolu** : cron bricolé, store parallèle, job maison pour ÉVITER l'API ou la base réelle de l'app. Coder → staging →
> test lourd → prod. Un blocage (accès, credential) se débloque via le lead, il ne se contourne pas.


## Ce que c'est

Inscription, facturation (Stripe) et ouverture des apps de chaque organisation. Next.js 15, Auth.js v5, Prisma 7 (pg-saas, base `hub`,
schéma `hub_app`), shadcn/Tailwind, Brevo pour les mails transactionnels (`lib/email/send.ts`).

## Session et identité

Le Hub est la seule source des utilisateurs des apps. Contrat : `docs/CONTRAT-HUB.md` §3.8 et §6bis.8.0.

- **Session d'un an, glissante.** La révocation se lit en base dans le callback `jwt` de `auth.ts`,
  sur `authAt`. Jamais sur `iat` : Auth.js le réécrit à chaque lecture, middleware compris (faille
  mesurée en prod le 07/11).
- **Preuve récente** : `lib/auth/recent-auth.ts` (24 h compte et admin, 7 j facturation).
- **Fournisseur OIDC** (Robert 29/11, VER-275 : « utiliser des choses standards […] du silent login ») : `oidc-provider`, `sub` =
  hub_user_id ; deux voies par app, l'OIDC (cible) ou le rebond jusqu'au passage. Porte locale : `api/apps/porte-locale` (§6bis.8.0.1).
- **Rebond** : `api/auth/bounce/prepare` et `complete`. Anti-boucle par app, sur 30 s, jamais remis à
  zéro sur `complete`. Aucun lien hors d'une adresse prouvée.
- **Batterie** : `bash scripts/batterie-lourd.sh <filtre>` (calcul sur node02, le bastion lit), sur ce qui est servi. Après une
  modification, rejouer chaque `SSO_SABOTAGE=<scénario>` : il doit échouer. Elle échoue s'il reste un compte. Les essais 48, 49 et la
  **recette de A à Z** (cas 50, prod, une organisation jetable, tableau et captures dans `.run/recette/`) ne tournent que nommés (`… 50-`).
  « Servi » = déploiement Nomad `successful`, jamais le seul `/api/health` (le canari répond avant la bascule). Pendant qu'elle tourne,
  ni ses specs ni ses scripts ne se modifient : bash relit un script en cours (26/11).
- **Signature vers les apps** : `lib/hmac/signature-hub.ts`, seul signataire, batterie comprise (`lib/signature-app.ts`, 27/11 : Academy refuse
  la v1). `HMAC_V2_APPS` (job) : apps en v2 (signature liée à la requête, usage unique) ; vide = v1. Prod : les cinq ; n'ajouter une app
  qu'après sa v2 servie ET mesurée. Une app ferme la v1 après un jour sans v1 reçue.
- **Rebond refusé** : jamais muet (08/11, Robert renvoyé sans un mot). Tout refus va sur `/auth/bounce/error` qui
  l'explique (`user_not_in_app`, `hub_user_conflict` : un compte d'app n'appartient qu'au premier compte Hub relié),
  et laisse `[bounce][refus]` (app, code, hub_user_id, jamais l'adresse) ; un succès, `[bounce][reussi]`. Batterie : `09-adresses` ; `10-creation`
  (OAuth jusqu'au fournisseur ; inscription pendant un déploiement : `SSO_PENDANT_DEPLOIEMENT=1 … 10-` après un push).
- **Variables du job** : toute variable lue par le code est rendue par `deploy/hub.nomad.hcl` (source de la CI) ou
  déclarée facultative avec sa raison (`__tests__/contrat/variables-job.test.ts`). Une clé de `nomad/jobs/hub` se pose AVANT le déploiement.
- **Essai** : le 5e mail Notifuse nourrit `tenant_trials` ; le tick (30 min) n'active qu'à 48 h. Drapeau
  `TRIAL_MACHINE_ENABLED` (`lib/trial/flag.ts`) rendu par le template depuis `nomad/jobs/hub` : absent = 1, seul `0` coupe.
  **Couper** : clé à 0, puis `nomad-v run hub`.
- **Academy** (22/11, Robert seul) : espace comme le CRM (`lib/apps/espace-app.ts`, tenant créé s'il manque).
  Plans à la main, hors Stripe et essai. Secret : `ACADEMY_HUB_API_SECRET` de `nomad/jobs/hub`.
- **Accès** (30/11) : `lib/tenant-apps/acces.ts`. « affichage » : ouvert par défaut. « action » (MCP, délégation, rebond, emprunt) : de plus
  sans coupure, organisation vivante, espace noté (le rebond le fait naître). `APPS_RESERVEES` fermées. Garde `contrat/acces-portes`, cas 64.
- **Plans d'Analytics et du CRM** : posés par `hub plan --app analytics|crm` et Stripe (`lib/plans/app-plan.ts`),
  avec le statut d'essai. Les apps stockent, rien n'est limité. **Aucun plan par défaut** (22/11) : créer un espace
  ou activer une app ne pose rien (`plan_unset` dans reconcile) ; offert = `grant_manual` hors `free`
  (`estPlanOffert`, même règle chez Twenty). `--plan none` retire un plan. Preuve : cas 14 (staging, Stripe test).
- **Porte MCP** (09/11, `docs/CONTRAT-MCP.md`) : `/api/mcp`, 4 outils pour toutes les apps. Le Hub est serveur OAuth
  et registre (`hub mcp-app add`), ne code aucun outil d'app, présente à l'app un JWT ES256 (`MCP_SIGNING_JWK`).
  `tenant_id` signé seulement si l'IA choisit un espace ; espace non relié → `hub relier --app <app>`.
- **Mode programme** (24/11, VER-241) : le code d'un client tourne dans le groupe `programme` (rise), sans réseau ni secret ;
  anciens clients par `hub.executer_programme`. Fermé par défaut : seule `app/api/mcp` l'offre. Preuve : `scripts/epreuve-programme.sh
  hub`, cas 18 à 20. Une app qui coupe ses réponses lit `X-Veridian-MCP-Appel`. Cas 20 jamais pendant un programme client.
- **Mon IA** (`docs/MON-IA.md`) : le connecteur d'abord, jamais de clé proposée ; clé = chat natif du CRM (`/api/ia/v1`).
  Fenêtre affichée seulement si elle répond (`POST /api/ia/etat`, 55). `hub ia brancher <email> --fournisseur <f> --depuis <VARIABLE>`.
- **Appartenance, rôle, délégation** (VER-245, contrat §5.19.3 à §5.19.5) : `lib/tenants/membres.ts` seul écrivain de
  `tenant_members`. Rôle porté aux apps (`ROLE_PORTE`) : fermé sans Robert. Liaisons (`DELEGATION_CIBLES`) : ouvertes, éteintes jusqu'au
  clic du propriétaire ; jamais de jeton à `act` sans « garde servie ». Organisation unique (§5.19.6, `hub org`). Cas 21 à 26.
- **Adresses** (§5.19.6 à 8) : changement fermé chez Academy et pour un compte non relié ; l'ancienne adresse annule 72 h. 30 à 33, 42.
- **Fournisseur d'une organisation** (§5.19.6) : OIDC ou SAML, `hub org idp` ou à l'écran (essai avant). Session bornée à l'org. 39, 41.
- **Connexion obligatoire** (§5.19.6, VER-261) : `hub org connexion`. Lecture d'espaces : `Preuve` (`lib/federation/obligation.ts`). 46.
- **Connexions extérieures** (`docs/CONNECTEURS.md`) : ouvertes par défaut (29/11), aucun appel réel en épreuve. 43.
- **Fournisseurs** (`docs/INTEGRATIONS.md`) : Microsoft, Google, Infomaniak ; le Hub garde le refresh token, rend un jeton par usage aux
  apps signées. Banc d'essai `/dashboard/admin/integrations` (provisoire : cible = « Connecter » dans le CRM et Notifuse).
- **CSP** (VER-265) : nonce (`lib/security/csp.ts`), bloquante (`CSP_MODE=appliquer`, retour `rapport`) ; rapports `[csp_violation]` ;
  garde : cas 52 ; zod sans eval (`lib/zod-sans-eval.ts`).
- **Garde rapide** : `__tests__/contrat/` (révocation sans `iat`, `authAt`, rebond, origines) ; tout nouvel
  `encode(` de JWT de session s'y ajoute. Détail : `docs/PARCOURS-IDENTITE.md`.
- **Sonde de prod** : « Sonde identité » de `hub-ci.yml` ; reconcile alerte au-dessus de `RESIDUE_SEUIL` (0).
- **Coupure** : aucune. `stack` : 2 copies sur 2 nœuds, roulant (VER-270). Tags Traefik : 12 s, regrouper. Batterie : aucun redéploiement.

## Que faire si

Outil admin : `hub` (`hub doctor` d'abord : santé, secret, auth admin). Aucune de ces commandes n'affiche de secret.

- **Un client ne peut plus se connecter** : `hub tenant <email>` (adresse prouvée ? apps liées ?), `hub audit --since <date>`.
  Adresse non prouvée : `hub invite <email>` (`--no-email` : lien seul). Entrer chez lui : `hub open <email>` (45) ; `hub admin-partout`.
- **Un rebond échoue** : `/auth/bounce/error?code=` dit pourquoi (`not_configured` : variable `<APP>_API_URL` ou
  `<APP>_HUB_API_SECRET` absente du job ; `unreachable` : l'app ; refus d'identité : voir « Rebond refusé »).
  `nomad-v logs hub` (tag `[bounce][refus]`). 3 rebonds rapides : anti-boucle, 30 s.
- **Le Hub est en 502** : `nomad-v state`, `nomad-v allocs hub`. Après un **reboot de nœud**, le réseau CNI n'est pas
  reconstruit : `nomad-v run hub` ne répare rien et `hub-selfheal` non plus. Runbook :
  `~/.claude/skills/nomad/reference/cluster-ops.md`, section « Piège CNI orphelin » (`nomad-v raw job restart -reschedule -yes hub`,
  puis purge des DNAT orphelins).
- **Couper un compte en urgence** : `hub app-access <email> --app twenty|analytics|cms --enabled false`, `hub unlink <email> --app <app>`
  ou `hub delete-tenant <email> --confirm` (irréversible, propage aux apps). Membre : `hub membre retirer` ; organisation :
  `hub suspension poser` (0 coupé et relu, 1 une app n'a pas suivi ; §5.19.3). Sessions : le client les coupe.
- **Cookie volé suspecté** : le client « se déconnecte partout » (Hub et apps, apps en échec nommées) ; changer son mot de passe aussi.
- **Clé de `nomad/jobs/hub`** : `nomad-v acl mint var-hub`, puis `nomad-v var hub fusionner nomad/jobs/hub` (JSON en entrée, `null` retire).
  Gabarits en `noop` (11/12 : une écriture redémarrait les deux copies ensemble) : elle agit au déploiement ou par `scripts/redemarrer-roulant.sh`.
- **Une app prend 401 ou 503 sur une route signée** : `[signe][refus]` dans les journaux (app, vérificateur, raison) ; au 10e en 15 min,
  alerte `signature.refus_en_serie` (règle Grafana `vrd-hub-signature-refus-serie`, champs de `detail` figés). `lib/hmac/refus-signe.ts`.
- **Renouveler le secret d'une app** (`lib/hmac/secrets-entrants.ts`, Prospection le 11/12) : neuf en second chez l'app, neuf au Hub
  (ancien gardé en `_SECOND` ou ancien nom), app au neuf, ancien retiré ; un redémarrage roulant à chaque pas.
- **`AUTH_SECRET` à changer** : coupe TOUTES les sessions du Hub et les rebonds en cours, pas celles des apps. Par `nomad-v raw` : SUSPENDU (24/11).
- **Restes de test** : `hub reconcile` (`testResidue.total`) et, par app, `scripts/orphelins-e2e.sh` (skill hub-admin).
  `delete-tenant` déprovisionne les apps (`lib/apps/deprovision.ts`). Cron : alerte au-dessus de `RESIDUE_SEUIL`.
- **Batterie rouge** : `e2e/systeme-sso/.run/resultat.txt`. ÉCHOUE = vrai défaut ; NON ABOUTI = pas mesuré (Hub en déploiement, jeton
  Nomad, compte non créé). Un filtre : `bash scripts/test-systeme-sso.sh 08-`.
- **Jeton Nomad 403** : `nomad-v acl status`, `nomad-v acl mint var-hub` ; jamais le jeton management.

## Où travailler (18/11)

Dossier principal, sur `main`, jamais en worktree, `git fetch && git status -sb` d'abord. Dév : `dev -d <domaine> pnpm dev`.

## Déploiement : la prod vient de `main`

`scripts/pousser-staging.sh` porte `main` sur `staging` (refuse un conflit). La CI pose `deploy/hub.nomad.hcl` ; `auto_revert` sur `stack`.
Version servie : `/api/health` ou `nomad job inspect hub`, jamais le miroir de nomad-veridian. CVE ou test rouge : pas de déploiement.

## Règles

- `hub_user_id` = `users.supabase_user_id`, jamais `users.id` (cuid sur la moitié des comptes).
- Toute route qui mène à une session d'app appelle `denyUnlessEmailProven` (`lib/auth/email-proof.ts`) ; un test le garde.
- `hub reconcile` (`lib/sync/`) n'écrit rien : une dérive se lit et se tranche (comptes de chaque app comparés au Hub).
- Toute écriture de plan se propage à l'app. Un refus n'écrit rien au Hub.
- Un tenant supprimé n'est jamais repris par une recherche par `userId` (`__tests__/contrat/tenant-supprime.test.ts`).
- Le dépôt est **public**, ses logs Actions aussi : aucune adresse client dans une réponse de cron.

- Variables d'exécution : job Nomad (`nomad/jobs/hub`), jamais de build-args. Stripe = vérité du billing (`lib/stripe/`). Couleurs OKLCH.
  `/api/health` reste disponible (garde du déploiement et sonde de la CI).

## Pricing et CI

Pricing : lire `docs/PRICING-VERIDIAN.md` avant de toucher au pricing, à l'essai, à Stripe ou aux limites. Tout illimité (Free 15 j,
marque blanche Business+), jamais de limite visible, Stripe → Hub → apps. CI `hub-ci.yml` : test → audit → docker → trivy → deploy-prod
(`main`) → smoke → rollback ; Dependabot : patch et mineures fusionnés seuls si verts (`fusion-dependances.yml`). Journaux : `obs search`.
