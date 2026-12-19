# Jetons OAuth chiffrés au repos (VER-290)

Préalable CASA du mail natif (VER-289, dépôt Google le 08/01/2027). Règle : **aucun jeton OAuth ne se lit dans la base du Hub.**
Preuve et mesure : `hub jetons etat` (0 = rien en clair, 1 = il en reste, 2 = mesure non aboutie).

## Où vit chaque jeton

| Jeton | Où | Protection |
|---|---|---|
| Connexions aux fournisseurs (Microsoft, Google, Infomaniak : `fournisseur_connexions`) et services extérieurs (`connexions_externes`) | Worker `coffre-clients` (D1) | enveloppe AES-256-GCM, clé maîtresse hors de pg-saas et de Nomad (docs/COFFRE.md) ; la colonne ne porte qu'une marque `coffre:<version>` |
| Envoi Gmail (Mail Gateway, `accounts` du fournisseur `google`) | `refresh_token`, `access_token` | scellé `j1.<clé>.<iv>.<chiffré>`, AES-256-GCM, données associées = fournisseur, compte, colonne |
| Connexion Google ou Microsoft au Hub (`accounts`) | rien | l'adaptateur Auth.js ne garde aucun jeton du fournisseur (`sansJetons`) |
| Fournisseur OIDC du Hub (`oidc_payloads` : jetons d'accès, jetons rafraîchis, codes, sessions) | colonne `id` = empreinte HMAC-SHA256 du jeton ; `payload` = `{ j: scellé, clientId }` | le scellé porte l'identifiant et le contenu, lié à sa ligne ; `Grant` garde son identifiant (non porteur) |
| Jetons d'accès émis par le Hub (MCP, comptes de service) | `oauth_tokens`, `oauth_service_tokens` | empreinte seulement, depuis l'origine |

Le mot de passe d'un compte `credentials` (empreinte bcrypt rangée par Auth.js dans `access_token`) n'est pas un jeton.

## Trousseau

- Variable Nomad `JETONS_CLES` (`nomad/jobs/hub`, `nomad/jobs/hub-staging`), rendue aux tâches `hub` et `hub-oidc`.
- Forme : `<id>:<32 octets en base64url>[,<id>:<clé>…]`. La **première** chiffre, toutes déchiffrent. Deux sous-clés HKDF par clé
  (chiffrement, empreinte). Code unique : `oidc/jetons.mjs`, lu par le Hub (`lib/auth/jetons-comptes.ts`) et par hub-oidc.
- Absente ou mal formée : refus net (hub-oidc ne démarre pas, l'écriture d'un jeton Gmail échoue). Jamais de repli en clair.
- Perte de la clé : aucune fuite. Les envois Gmail demandent un nouveau consentement, les apps reconnectent leurs utilisateurs (silencieux si
  la session du Hub vit).

## Rotation

1. Clé neuve EN TÊTE, sans rien afficher : `scripts/jetons-rotation.sh hub ajouter k2` (`lister` : les identifiants seuls).
2. `scripts/redemarrer-roulant.sh` : les deux tâches lisent le trousseau à deux clés.
3. hub-oidc rechiffre seule ses lignes au démarrage puis chaque heure ; `hub jetons tourner` rechiffre les comptes.
4. `hub jetons etat` : plus rien sous l'ancienne clé (`par_cle`). Alors seulement `scripts/jetons-rotation.sh hub retirer k1`, et
   redémarrer. Le script refuse de retirer la clé en tête ou la dernière (éprouvé sur staging le 19/12 : s1 → s2).

Une ligne d'`oidc_payloads` dont le scellé ne s'ouvre pas avec une clé CONNUE (altérée, déplacée) est retirée ; sous une clé inconnue
(clé retirée trop tôt), elle est gardée et signalée (`[oidc][jetons]`).

## Gardes

- `oidc/test/jetons.test.mjs` (vrai PostgreSQL) : rien du jeton ni du contenu ne se lit en base, une ligne déplacée ne s'ouvre plus,
  la conversion et la rotation ne coupent personne.
- `__tests__/lib/auth/jetons-comptes.test.ts` : connexion sans jeton, Gmail scellé, conversion, rotation, refus sans trousseau.
- `__tests__/api/gmail/connect/callback.test.ts` : le rappel Gmail n'écrit aucun jeton en clair.
