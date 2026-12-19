# Auto-évaluation CASA du Hub (VER-292)

Date : 19/12/2026. Base : OWASP ASVS, exigences CASA Tier 2 (App Defense Alliance). Échéance : 07/01/2027, dépôt Google le 08/01/2027.
Contexte : portée restreinte `gmail.readonly` (VER-289), voir `docs/VERIFICATION-GOOGLE.md`.

## Cible et périmètre

- Code : commit `e72c0f6` (HEAD de `main` au moment du scan), branche de travail `worktree-agent-a15563dab04d79ec6`.
- Production `https://app.veridian.site` : sert la version `91159f5` (trois commits derrière `main`). Scan passif seulement.
- Staging `https://hub.staging.veridian.site` : `/api/health` répond 200 mais `version: "unknown"` : on ne peut pas confirmer qu'il sert `main`. Scan actif (non authentifié) seulement sur staging.
- Non couverts ici : parcours authentifiés (pas d'identifiant de test partagé dans ce scan), Worker `coffre-clients`, apps filles.

## Outils et versions

| Outil | Version / image | Lieu d'exécution | Résultat |
|---|---|---|---|
| Semgrep (règles `p/owasp-top-ten`, `p/typescript`, `p/nextjs`, `p/react`, `p/secrets`) | image `semgrep/semgrep:latest` (digest non relevé) | rise, source streamée depuis `git archive HEAD` | 50 constats, 24 erreurs d'analyse de fichiers (scripts shell et YAML non pris en charge) |
| OWASP ZAP baseline (passif) | `ghcr.io/zaproxy/zaproxy:stable`, digest `sha256:d0fa70b1d435…` | rise | voir section DAST |
| OWASP ZAP full scan (actif, staging) | même image | rise | non abouti, voir section DAST |
| `pnpm audit --prod` | pnpm du dépôt | bastion (réseau seulement, pas de calcul) | 1 modéré |

Le scan SAST a été lancé sans `--config` local : aucune règle maison. Les rapports bruts sont dans `.run/casa/` (non suivi par git, ne pas commiter).

## Constats

Verdicts : **Vrai, corrigé** (correction et test rouge puis vert) · **Faux positif** (preuve donnée) · **Risque accepté** (justification) · **Reste** (à faire avant le dépôt).

| ASVS | Constat | Source | Verdict | Correction ou justification |
|---|---|---|---|---|
| V14.4 (en-têtes) | `Permissions-Policy` absente de toutes les réponses | ZAP prod (5), curl staging et prod | Vrai, corrigé, faible | `next.config.js` : `camera=(), microphone=(), geolocation=(), usb=()` sur `/:path*`. Test `__tests__/config/next-config-permissions-policy.test.ts` (vert). |
| V2.1, V8.3 (mot de passe jamais en URL) | Le formulaire de connexion n'a pas d'attribut `method` : sans hydratation il part en GET avec le mot de passe dans l'URL | ZAP prod (« Sensitive information in URL », instances `/login?email=…&password=…`) | Vrai, corrigé, moyen | `components/auth/LoginForm.tsx` : `method="post"`. Test `__tests__/components/login-form-post.test.ts` : rouge avant, vert après (lourd, rise). |
| V14.2 (injection, CI) | `${{ inputs.* }}` interpolé dans des blocs `run:` de `_audit-cve.yml` | semgrep `run-shell-injection` (2) | Vrai, corrigé, faible | Entrées passées par `env:` (`GESTIONNAIRE`, `OMETTRE_DEV`, `CHEMIN_APP`). Les entrées viennent de nos propres workflows, donc le risque est faible, mais la classe est supprimée. YAML validé. |
| V6.2, V11 (cryptographie) | `createDecipheriv` en GCM sans `setAuthTag` apparent (7) | semgrep `gcm-no-tag-length` | Faux positif | Chaque fichier appelle `setAuthTag` : `lib/coffre/chiffre.ts`, `lib/oidc/secrets-clients.ts`, `oidc/cles.mjs`, `oidc/jetons.mjs`, `scripts/preuve-coffre-dump.mjs` (2). Règle aveugle à l'appel séparé. |
| V6.4 (secrets) | Motif « Google OAuth access token » dans des tests (3) | semgrep `detected-google-oauth-access-token` | Faux positif | Valeurs fictives `ya29.login` et `ya29.gmail` dans `__tests__/lib/auth/jetons-comptes.test.ts`. Aucun jeton réel. |
| V14.2 (dépendances) | `semver` < 7.8.6, ReDoS (GHSA-rfgr-cjwv-66j6), modéré | `pnpm audit --prod` | Risque accepté pour l'instant | Chaîne `next > styled-jsx > @babel/core > semver`, usage à la compilation, pas d'entrée utilisateur. Correctif prévu : `pnpm.overrides` vers 7.8.6, **non appliqué** : sans régénération du lock, `pnpm install --frozen-lockfile` échoue en CI. Voir « Reste ». |
| V14.2 (CI) | 33 actions GitHub référencées par tag mutable, pas par SHA | semgrep `github-actions-mutable-action-tag` | Reste | À épingler par SHA avant dépôt. Non traité ici (workflows partagés, à faire avec la CI). |
| V14.2 (CI) | Dependabot sans `cooldown` (5) | semgrep `dependabot-missing-cooldown` | Reste, faible | Configuration `.github/dependabot.yml`, à compléter. |
| V14.4 (en-têtes) | « CSP non définie » et « anti-clickjacking absent » sur `/` | ZAP prod | Faux positif (non reproduit) | `curl -I https://app.veridian.site/` (19/12) : `content-security-policy` avec nonce, `x-frame-options: SAMEORIGIN`, `strict-transport-security` présents sur la réponse 307. ZAP a vu une autre réponse : à relancer après déploiement. |
| V14.4 (TLS) | « HSTS non définie » sur `/` | ZAP prod | Faux positif (non reproduit) | Présent sur la réponse 307 de `/` (curl ci-dessus). |
| V14.5 (CORS) | `Access-Control-Allow-Origin: *` sur `/api/mcp` et points OAuth publics | ZAP prod (« Cross-Domain Misconfiguration ») ; `lib/mcp/config.ts` `CORS` | Risque accepté | Points publics OAuth : aucun cookie lu, jeton porteur seulement, pas d'identifiants en CORS (`credentials` absent). Un `*` n'ouvre donc aucune session. |
| V14.4 (CSP) | `style-src 'unsafe-inline'`, `img-src https:`, `frame-src` avec `*.app.veridian.site` | ZAP prod (wildcard, unsafe-inline) | Risque accepté | `style-src 'unsafe-inline'` exigé par React (commentaire dans `lib/security/csp.ts`). `img-src https:` pour les avatars des fournisseurs. Les scripts restent limités par nonce. Resserrement possible, non prioritaire. |
| V14.2 (SRI) | Sous-ressources externes sans `integrity` | ZAP prod | Risque accepté | Google Tag Manager et Stripe.js chargent des scripts dynamiques, SRI non applicable à ce cas. |
| V3.4 (cookies) | Cookie `veridian-session-hint` lisible par JS (`httpOnly: false`), JWT HS256 contenant l'e-mail, scopé `.veridian.site` | lecture du code, `lib/auth/session-hint-cookie.ts` | **Décision de Robert** | Voulu (la landing le lit). Un script injecté sur un sous-domaine `*.veridian.site` (ex. site client) lit l'e-mail de l'utilisateur. Le cookie de session reste `httpOnly`. Options : garder et documenter, ou ne pas porter l'e-mail dans le hint. |
| V2.2 (limitation de débit) | Connexion et inscription limitées | lecture du code : `lib/auth/rate-limit.ts` (`credentialsLoginLimiter`, `signupLimiter`) | Présent, non testé ici | Les tests de la batterie (`I-01-brute-force-login`) couvrent le cas : non rejoués dans cette session. |
| V8.3 (journalisation sans secret) | Motifs de secrets dans les journaux | semgrep `secrets` | Aucun constat | La règle secrets ne remonte que les tests fictifs ci-dessus. |
| V5 (redirections) | Redirections ouvertes | lecture du code : `lib/auth/safe-callback.ts`, `validateReturnUrl` | Présent, non testé ici | Garde en place sur `/auth/mfa`, `/api/auth/mfa/verify`, `/api/gmail/connect`. |

## DAST

- **Prod, passif (`zap-baseline.py`)** : premier essai interrompu (rc=137 : tué au démarrage, sans rapport). Relancé avec `JAVA_OPTS=-Xmx2g` : rc=0, rapport `.run/casa/zap-prod/prod.json`. 7 types d'alertes de risque moyen (CSP, CORS sur `/api/mcp`, SRI, anti-clickjacking sur `/`) et 7 de risque faible (dont « Permissions Policy », corrigée). Le détail est dans le tableau. Aucune attaque active.
- **Staging, actif : abouti le 19/12 (VER-298).** Cause des rc=137 : `control-plane-audit --enforce` arrête tout conteneur non déclaré au
  bout de 5 min. Le scan passe désormais par le job batch Nomad `zap-dast` (lanceur `zap-dast <cible> full`, cibles `*.staging` seules).
  Run `dispatch-1797707942-58604dfa` sur rise : 8 min, rc_zap=0, **136 règles passées, 0 FAIL, 7 avertissements**, sans session
  authentifiée. Rapports sur le nœud (14 jours), hors dépôt.

| Alerte ZAP (id) | Verdict | Exigence |
|---|---|---|
| Sensitive Information in URL (10024) : `/signup?…password=…` | **Vrai, corrigé** : `method="post"` sur tout formulaire à secret (inscription, réinitialisation, changement, onboarding, coffre, Mon IA), garde de classe `__tests__/contrat/formulaires-secret-post.test.ts` vue rouge | 2.1.1 |
| Absence of Anti-CSRF Tokens (10202, 20012) sur `/login` | Faux positif : la soumission passe par `signIn()` d'Auth.js, protégée par son jeton CSRF en double cookie ; le `<form>` n'est jamais posté sans JS vers une action | 3.1.5 |
| CORS Misconfiguration (40040) sur `/`, `/privacy` | Non reproduit : aucune `Access-Control-Allow-Origin` renvoyée (curl `Origin: null` et `evil.example`) ; ces routes redirigent vers la vitrine statique | 14.5 |
| CSP (10055 : unsafe-inline, wildcard, directive sans repli) | Staging en `CSP_MODE=rapport` ; prod en mode bloquant avec nonce. `style-src 'unsafe-inline'` : risque accepté (voir plus haut) | 14.4 |
| Proxy Disclosure (40025), Big Redirect (10044), COEP/COOP/CORP (90004) | Informatif ou faible : Traefik et Cloudflare se nomment ; corps des 307 sans donnée ; en-têtes d'isolation non requis | 14.4 |

## Ce qui n'est pas mesuré

- `tsc --noEmit -p .` (lourd, rise) : 4 erreurs, toutes `@veridian/shared` introuvable (`shared/shared/index.ts` absent : sous-module git non extrait dans ce worktree) et `lib/pricing/plans.ts`. Aucune dans les fichiers touchés. Environnemental, pas introduit ici. **À relancer dans un worktree avec le sous-module.**
- ESLint : le premier passage a levé une erreur de règle absente (commentaire `eslint-disable` qui cite une règle non chargée, copié du test voisin). Corrigé en supprimant le commentaire. Le second passage n'a pas pu tourner (fusible disque de rise, 15 %) : **à relancer**.
- Vitest des trois garde-fous : vert (rise, `vitest-2.log`).
- Staging DAST actif : non abouti (voir ci-dessus).
- Version servie en staging : inconnue (`version: "unknown"`).
- Rejeu du parcours de connexion dans un vrai navigateur après correction : non fait (pas de déploiement de ma branche).

## Reste à faire avant le dépôt Google

1. Fusionner la branche dans `main`, puis vérifier que staging sert le nouveau commit, puis relancer ZAP staging et prod.
2. Appliquer le correctif `semver` : `pnpm.overrides` puis `pnpm install --lockfile-only` (lourd) et commit du lock, avant `pnpm audit` vert.
3. Épingler les actions GitHub par SHA et compléter `dependabot.yml` (cooldown).
4. Décision de Robert : cookie `veridian-session-hint` (voir tableau).
5. Refaire le parcours de connexion dans un vrai navigateur après déploiement (formulaire en POST, mot de passe absent de l'URL).
6. Relire le rapport staging complet et l'ajouter au présent document.
