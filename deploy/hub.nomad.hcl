# hub.nomad.hcl — SOURCE DE VÉRITÉ GITOPS du déploiement PROD du Hub.
#
# Miroir versionné (dans CE repo) du job Nomad réellement déployé. La CI injecte
# le tag d'image promu (var image_tag) puis `nomad job plan`→`run`. Patron de
# référence : veridian-prospection/deploy/README.md (canon SSH-bastion Robert
# 2026-07-11). Adaptation Hub : cf deploy/README.md (migrate-on-boot, pas de step
# migrate CI).
#
# Veridian Hub (orchestrateur auth/billing/provisioning, Next.js, port 3000).
# Placement : nœuds d'application (meta.role contient app : ovh-prod, app-01), réparti par zone. DB actuelle =
# base pg-saas (depuis le 09/11/2026) : un déploiement ne touche pas la base.
# Le contrat runtime ne hardcode plus l'URL complète : `DATABASE_URL` est
# composée depuis les variables d'endpoint `HUB_DATABASE_*` et le secret
# `PG_SAAS_PASSWORD` (pg-saas, plan §21).
# Demain, le cutover HA remplace seulement l'endpoint (`HUB_DATABASE_MODE`,
# `HUB_DATABASE_SERVICE_NAME`, host/port ou proxy) sans changer le code Hub.
# TLS terminé par Traefik (certresolver letsencrypt sur app.veridian.site).
# Secrets = Nomad Variable nomad/jobs/hub (JAMAIS en clair).
# ⚠️ Stripe LIVE en prod (clés dans la Nomad var).
#
# Base : grappe pg-saas (Patroni, plan nomad-veridian §21). L'ancienne base hub-db est purgée (09/11/2026).

# Groupes sur rise (ateliers statiques, programme) : leur propre tag, que la CI ne passe PAS. Le 11/12, chaque déploiement du
# Hub les recréait tous en même temps sur rise (même image), et celui de 22:51 a contribué à la perte du battement Nomad de
# rise (démarrages bloqués en attente disque). Leur montée de version est un geste délibéré, un groupe à la fois, quand le
# code de l'atelier ou du programme change : changer ce défaut, déployer, attendre qu'il soit sain avant le suivant.
variable "image_tag_rise" {
  type        = string
  description = "Tag de l'image du Hub pour les groupes sur rise (ateliers statiques, programme). Jamais passé par la CI."
  default     = "v0.5.322"
}

variable "image_tag" {
  type        = string
  description = "Tag de l'image ghcr.io/christ-roy/veridian-hub promue en prod (injecté par la CI)."
  # Recale sur ce qui tourne reellement en prod : le defaut retardait d'une
  # version et un deploiement hors CI aurait retrograde le Hub. Ce defaut se
  # perime a chaque promotion ; le verifier fait partie de tout deploiement
  # hors CI de ce fichier.
  # Recale le 2026-08-29 : mesure sur le job Nomad vivant = v0.5.32, deux
  # promotions devant ce defaut. Aucun effet sur le deploiement, la CI injecte
  # -var image_tag ; l'effet est sur la VERITE des plans hors CI, ou le defaut
  # affichait une retrogradation qui n'existait pas et bloquait le chantier
  # perms des secrets.
  # Recale le 2026-09-24 (chantier durcissement conteneurs) : mesure sur le
  # job Nomad vivant = v0.5.35, juste avant ce commit.
  default     = "v0.5.35"
}

# Tenants dont l'abonnement a son propre atelier (8 premiers caractères hexadécimaux du tenant_id). Décision A, 23/11.
# 8fa7e09d : tenant de test (compte +preprod de Robert), D1 ; 359b76d5 : Robert, D3 (dossier migré à froid par l'infra).
locals {
  ateliers = ["8fa7e09d", "359b76d5"]
}

job "hub" {
  datacenters = ["veridian-eu"]
  type        = "service"
  priority    = 80

# veridian-contract:start
# veridian.contract.version=1
# veridian.managed_by=repo
# veridian.environment=production
# veridian.tier=saas-prod
# veridian.criticality=A
# veridian.owner=platform
# veridian.objective=availability-99.95
# veridian.rto_minutes=2
# veridian.rpo_minutes=5
# veridian.state=local-state
# veridian.mobility=local-gap
# veridian.preemptible=false
# veridian.staging_job=hub-staging
# veridian.promotion_policy=staging-required
# veridian-contract:end

  group "stack" {
    # Deux copies, sur deux nœuds d'application distincts (VER-270, 27/11) : plafonds, budget et verrou de programme partagés en base
    # (compteurs_fenetre, advisory lock), prouvés à deux instances. Plan à blanc du 27/11 : 1 création, aucune préemption.
    count = 2

    # auto_revert : un deploy prod qui n'atteint jamais healthy restaure la
    # dernière version saine (zéro trou prod). min_healthy_time : l'alloc doit
    # rester saine 15s avant d'être comptée healthy (anti-flap).
    # Roulant, une copie à la fois (27/11, v248) : à deux copies sous `distinct_hosts` et deux nœuds d'application seulement, un canari
    # serait une TROISIÈME allocation sans nœud où aller (v248 : canari jamais placé, déploiement figé). L'autre copie sert pendant que la
    # première est remplacée ; `shutdown_delay` (30 s) laisse Traefik la retirer avant l'arrêt. Le bleu-vert d'avant (canari = 1,
    # 07/11) valait pour une copie unique : l'ancienne s'arrêtait d'abord, 11 à 14 s de 404 et 502.
    update {
      max_parallel      = 1
      canary            = 0
      min_healthy_time  = "15s"
      healthy_deadline  = "5m"
      progress_deadline = "10m"
      auto_revert       = true
    }

    # Nœuds d'application (ovh-prod et app-01, VER-270, infra 27/11) : l'entrée pg-saas 172.26.64.1:15432 (pont Nomad) existe sur les deux.
    # Avant : épinglé à ovh-prod ; plein, le canari n'y entrait plus (préempter sec-scan, job système, échoue à l'application du plan :
    # « maximum attempts reached (5) », déploiement bloqué le 27/11 de 19:10Z). Sur app-01, le siège `prod-capacity-reserve` se préempte.
    constraint {
      attribute = "${meta.role}"
      operator  = "set_contains"
      value     = "app"
    }

    # Deux zones (ovh, app01) : prépare count = 2 sans que les deux copies tombent sur le même nœud.
    spread {
      attribute = "${meta.zone}"
      weight    = 100
    }

    # Jamais deux copies sur le même nœud (parente et infra, 27/11 ; lint CIBLE-MEME-NOEUD) : une panne de nœud n'emporte jamais tout
    # le Hub. D'où la mise à jour roulante ci-dessus, sans canari.
    constraint {
      operator = "distinct_hosts"
      value    = "true"
    }

    restart {
      attempts = 10
      interval = "10m"
      # 2 s (et non 15) : retour servi après un plantage en ~6 s, mesuré sur le CMS le 09/11 (26 s avant).
      delay    = "2s"
      mode     = "delay"
    }

    network {
      mode = "bridge"
      # Les ingress tournent sur plusieurs nœuds. Le port applicatif doit donc
      # être annoncé sur le réseau Tailscale commun, pas sur l'IP publique du
      # nœud d'allocation (qui est filtrée entre origines et provoque un 504).
      port "http" {
        to           = 3000
        host_network = "tailscale"
      }
      # Fournisseur OIDC (tâche hub-oidc, docs/OIDC-FOURNISSEUR.md) : même réseau que http, joint par Traefik sous /oidc/.
      port "oidc" {
        to           = 3300
        host_network = "tailscale"
      }
    }

    # ---- hub-oidc : le Hub fournisseur OpenID Connect (VER-275), émetteur https://app.veridian.site/oidc ----
    # Routeur à part, plus prioritaire que hubprod : seul /oidc/* va à hub-oidc, tout le reste reste à Next. `/oidc/` avec la
    # barre finale : `/oidc-interne/…` (appel du Hub, réseau du groupe seulement) ne sort jamais par Traefik.
    service {
      name     = "hub-oidc"
      provider = "nomad"
      port     = "oidc"
      tags = [
        "traefik.enable=true",
        "traefik.http.routers.huboidc.rule=Host(`app.veridian.site`) && PathPrefix(`/oidc/`)",
        "traefik.http.routers.huboidc.priority=100",
        "traefik.http.routers.huboidc.entrypoints=websecure",
        "traefik.http.routers.huboidc.tls=true",
        "traefik.http.routers.huboidc.tls.certresolver=letsencrypt",
        "traefik.http.routers.huboidc.middlewares=hub-retry@nomad",
        "traefik.http.services.hub-oidc.loadbalancer.healthcheck.path=/oidc/.well-known/openid-configuration",
        "traefik.http.services.hub-oidc.loadbalancer.healthcheck.interval=2s",
        "traefik.http.services.hub-oidc.loadbalancer.healthcheck.timeout=1s",
      ]
      check {
        type     = "http"
        path     = "/oidc/.well-known/openid-configuration"
        interval = "15s"
        timeout  = "5s"
        task     = "hub-oidc"
        check_restart {
          limit = 4
          grace = "60s"
        }
      }
    }

    service {
      name     = "hub"
      provider = "nomad"
      port     = "http"
      tags = [
        "traefik.enable=true",
        "traefik.http.routers.hub.rule=Host(`hub-lab.veridian.site`)",
        "traefik.http.routers.hub.entrypoints=web",
        "traefik.http.routers.hub.middlewares=internal-only@nomad",
        "traefik.http.routers.hubsec.rule=Host(`hub-lab.veridian.site`)",
        "traefik.http.routers.hubsec.entrypoints=websecure",
        "traefik.http.routers.hubsec.middlewares=internal-only@nomad",
        "traefik.http.routers.hubsec.tls=true",
        "traefik.http.routers.hubprod.rule=Host(`app.veridian.site`)",
        "traefik.http.routers.hubprod.entrypoints=websecure",
        "traefik.http.routers.hubprod.tls=true",
        "traefik.http.routers.hubprod.tls.certresolver=letsencrypt",
        "traefik.http.routers.hubprod.middlewares=hub-retry@nomad",
        # Bleu-vert : Traefik n'envoie du trafic a une instance que si elle repond a /api/health, et rejoue sur l'autre une
        # connexion refusee. Les canary_tags du premier essai ouvraient 11 s de 404 a la promotion (07/11, 23:40).
        # Ne pas changer ces tags dans un deploiement ordinaire : deux versions aux tags differents donnent a Traefik deux
        # definitions du meme routeur, il l'ecarte, 12 s de 404 (mesure le 07/11 a 23:57). Changer les tags = deploiement annonce.
        "traefik.http.services.hub.loadbalancer.healthcheck.path=/api/health",
        "traefik.http.services.hub.loadbalancer.healthcheck.interval=2s",
        "traefik.http.services.hub.loadbalancer.healthcheck.timeout=1s",
        "traefik.http.middlewares.hub-retry.retry.attempts=4",
        "traefik.http.middlewares.hub-retry.retry.initialinterval=200ms",
      ]
      check {
        type     = "http"
        path     = "/api/health"
        interval = "15s"
        timeout  = "5s"
      }
    }

    # ---- hub (Next.js, port 3000) ----
    task "hub" {
      driver         = "docker"
      user           = "nextjs"
      # Traefik relit le catalogue toutes les 15 s : l'allocation sortante sert encore pendant qu'il l'oublie.
      shutdown_delay = "30s"
      kill_timeout   = "30s"
      # Atelier en libre-service (VER-278) : le Hub dispatche `hub-atelier` dans le namespace `ateliers` avec l'identité de CETTE tâche
      # (politique hub-ateliers-dispatch de l'infra : dispatch-job, read-job, list-jobs dans ateliers seulement). Aucun jeton rangé.
      identity {
        env = true
      }
      env {
        # Le tag servi, passé en Meta image_tag au dispatch d'un atelier : l'atelier tourne la même image que le Hub.
        HUB_IMAGE_TAG = "${var.image_tag}"
      }
      service {
        name     = "hub-selfheal"
        provider = "nomad"
        port     = "http"
        tags     = ["traefik.enable=false"]
        check {
          type     = "http"
          path     = "/api/health"
          interval = "15s"
          timeout  = "5s"
          check_restart {
            limit           = 4
            grace           = "120s"
            ignore_warnings = false
          }
        }
      }
      config {
        # Durcissement Unix : empeche un processus non privilegie d'elever ses
        # droits via un binaire setuid. C'est le maillon entre « shell dans le
        # conteneur » et « root sur l'hote ». N'affecte PAS un processus qui
        # ABANDONNE ses droits au demarrage, seulement celui qui en gagne.
        security_opt    = ["no-new-privileges:true"]
        readonly_rootfs = true
        cap_drop        = ["ALL"]

        # Identification lisible du conteneur (2026-09-07). Nomad ne pose que
        # `com.hashicorp.nomad.alloc_id` : rien ne disait a quelle application
        # appartenait un conteneur. Les quatre premieres valeurs sont
        # interpolees par Nomad a l'execution, les deux dernieres sont des
        # proprietes du fichier (dossier jobs/<tier>/ et table du script
        # scripts/poser-labels-conteneurs.py).
        labels = {
          "site.veridian.job"   = "${NOMAD_JOB_NAME}"
          "site.veridian.group" = "${NOMAD_GROUP_NAME}"
          "site.veridian.task"  = "${NOMAD_TASK_NAME}"
          "site.veridian.node"  = "${node.unique.name}"
          "site.veridian.tier"  = "saas-prod"
          "site.veridian.app"   = "hub"
        }
        image = "ghcr.io/christ-roy/veridian-hub:${var.image_tag}"
        init  = true
        ports = ["http"]

        mount {
          type     = "tmpfs"
          target   = "/tmp"
          readonly = false
          tmpfs_options { size = 67108864 }
        }
        mount {
          type     = "tmpfs"
          target   = "/app/.next/cache"
          readonly = false
          tmpfs_options { size = 134217728 }
        }
      }
      template {
        destination = "secrets/hub.env"
        perms       = "600"   # secret: lisible du seul proprietaire
        # noop (11/12) : sans lui, toute écriture dans la Variable redémarrait les deux copies EN MÊME TEMPS (coupure mesurée à 18:02).
        # Une clé posée s'applique au déploiement suivant, ou tout de suite par scripts/redemarrer-roulant.sh (une copie à la fois).
        change_mode = "noop"
        env         = true
        data        = <<EOH
NODE_ENV=production
PORT=3000
HOSTNAME=0.0.0.0
NEXT_TELEMETRY_DISABLED=1
AUTH_TRUST_HOST=true
DEPLOY_ENV=prod
# Administrateurs de plateforme, par hub_user_id (VER-263). L'autre ligne ne sert qu'aux rapports.
PLATFORM_ADMINS=53245ae1-6bf8-4ec6-870f-32d75b7c0281
ADRESSES_OPERATEUR=brunon5robert@gmail.com,robert.brunon@veridian.site

AUTH_URL=https://app.veridian.site
NEXTAUTH_URL=https://app.veridian.site
NEXT_PUBLIC_SITE_URL=https://app.veridian.site
DASHBOARD_SITE_URL=https://app.veridian.site
DOMAIN=app.veridian.site
LANDING_ORIGIN=https://veridian.site

NEXT_PUBLIC_NOTIFUSE_URL=https://notifuse.app.veridian.site
NEXT_PUBLIC_NOTIFUSE_API_URL=https://notifuse.app.veridian.site/api/v1
NOTIFUSE_API_URL=https://notifuse.app.veridian.site
NOTIFUSE_API_ENDPOINT=https://notifuse.app.veridian.site

NEXT_PUBLIC_PROSPECTION_URL=https://prospection.app.veridian.site
PROSPECTION_API_URL=https://prospection.app.veridian.site
PROSPECTION_INTERNAL_URL=https://prospection.app.veridian.site

# Bascule vers le NOUVEAU moteur analytics (fork Rybbit rebrandé Veridian).
# L'ancien n'exposait pas la route interrogée au login (GET /api/users/by-email,
# vérifié : "Cannot GET") : la découverte analytics ne fonctionnait donc pas.
ANALYTICS_API_URL=https://analytics.app.veridian.site
# URL ouverte au CLIENT depuis la carte Analytics du tableau de bord. Lue au
# runtime (composant serveur) : changer cette valeur ne demande PAS de
# reconstruire l'image. Sans elle, le défaut en dur de attach-downstream.ts
# s'applique — et il pointait encore sur l'ancien moteur.
NEXT_PUBLIC_ANALYTICS_URL=https://analytics.app.veridian.site
# CRM Veridian (Twenty) : provisioning signé et rebond, CONTRAT-HUB §5.1 et §6bis.8. Secret = HUB_API_SECRET de nomad/jobs/crm.
CRM_API_URL=https://crm.app.veridian.site
# Academy (e-learning) : même contrat que le CRM, app réservée aux comptes activés (Robert, 22/11).
ACADEMY_API_URL=https://academy.app.veridian.site
# Ateliers « Mon IA » (moteur abonnement, docs/MON-IA.md) : un par tenant ouvert, adresses lues dans local/ateliers
# (template à part, sans redémarrage du Hub).
ATELIER_PAR_TENANT_FICHIER=/local/ateliers
# Abonnement ouvert par tenant (hub ia atelier ouvrir) ; plafond de tenants ouverts, 1 faute d'isolation par processus.
ATELIER_CAPACITE=2
# Mode programme de la porte MCP : adresse du moteur, lue dans local/programme. Absent : le 4e outil n'est pas offert.
PROGRAMME_FICHIER=/local/programme
# Fusible du retrait au CRM (lib/apps/retrait-crm.ts) : levé le 23/11, correctif du CRM en prod (job crm v30, a0965d8). 1 = retenir.
CRM_RETRAIT_FUSIBLE=0
# Rôle d'organisation porté aux apps (lib/tenants/roles.ts, §5.22) : vide = fermé, sauf organisations marquées de test. Ids de tenants ou « tous ».
# Ouvrir un vrai client : accord de Robert d'abord.
ROLE_PORTE=
# Lecture d'activité par Academy (§5.19.6) : organisations nommées, jamais « toutes ». Celle de Robert, qui l'a demandée (24/11).
ACTIVITE_ORGANISATIONS=359b76d5-bab7-4773-a889-cf4cf0248869
# Délégation entre apps (§5.23) : cibles qui ont dit « garde servie ». Vide = aucun jeton, aucune poignée.
# Ouvert à toutes le 24/11. Depuis le 25/11 (Robert) : ACTIVE par défaut où les deux apps sont ouvertes (lib/delegation/etat.ts), se coupe d'un clic, et
# la coupure tient. `<cible>@test` = organisations marquées de test. Refermer : vider, puis déployer.
DELEGATION_CIBLES=crm,notifuse,prospection,academy@test
# Le CRM comme SOURCE pour TOUTES les organisations depuis le 26/11 (épreuves communes 48 staging et 49 prod vertes ; Robert 25/11 : « 3 oui », apps
# d'un même Hub connectées nativement). Séquences (envoient des mails) : jamais par défaut. Academy : organisations de test, sa réserve d'abord.
DELEGATION_SOURCES=crm
# Événements entre apps (F3) : `notifuse>crm` = tous, `notifuse>crm@<tenant>` = une organisation, `@test` = marquées de test. Vide = fermé. Ouvert, il
# est allumé par défaut où Mail et le CRM sont ouverts (PAR_DEFAUT, lib/delegation/etat.ts), le propriétaire le coupe d'un clic. Seule ouverte (25/11) : celle de Robert ; le CRM sert sa garde (940b9eb,
# Liaisons 0.5.0 chez lui), parcours vert en staging (cas 27). Ouvrir une autre organisation : le CRM d'abord. Depuis le 26/11, aussi les organisations
# marquées de test (`@test`) : parcours Mail complet de la session Mail et recette de A à Z (cas 50) en prod, sans aucun client.
DELEGATION_EVENEMENTS="notifuse>crm@359b76d5-bab7-4773-a889-cf4cf0248869,notifuse>crm#activite@359b76d5-bab7-4773-a889-cf4cf0248869,notifuse>crm@test,notifuse>crm#activite@test,analytics>crm#visite@359b76d5-bab7-4773-a889-cf4cf0248869,analytics>crm#visite@test"
# Connexions extérieures (docs/CONNECTEURS.md) : ouvertes à tous depuis la décision de Robert du 29/11 (VER-279, « tout doit etre natif et ouvert
# completement ») : sans `CONNECTEURS_OUVERTS`, elles sont ouvertes. Fermer en urgence : `CONNECTEURS_OUVERTS=0`, puis déployer.
# Signature des appels du Hub vers les apps (lib/hmac/signature-hub.ts) : v2 (méthode, chemin, query, empreinte du corps, usage unique) pour
# les apps listées, v1 ailleurs. N'ajouter une app qu'une fois sa vérification v2 servie et MESURÉE en prod (outil : v2 2xx, rejeu 401, autre
# route 401, v1 2xx). Mail (bd3e66dc) et Academy (1e707d7) mesurés le 26/11. Analytics : v2 refusée en prod le 26/11, pas encore. Retour
# arrière : retirer l'app, puis déployer.
HMAC_V2_APPS=notifuse,academy,analytics,prospection,crm,builder
# CSP (VER-265) : rapport = Report-Only (violations dans les journaux, [csp_violation]) ; appliquer = bloquante, après un parcours relu.
CSP_MODE=appliquer
# Adresses à qui le Hub n'écrit jamais (lib/email/send.ts) : la boîte perso de Robert pour le compte « Préprod CRM » (24/11).
MAILS_BLOQUES_SHA256=ff9b9ff3e94543f4
# Tâche hub-oidc sur le réseau du groupe (POST /oidc-interne/deconnecter, signé) : jamais par Traefik.
OIDC_INTERNE_URL=http://127.0.0.1:3300
{{ with nomadVar "nomad/jobs/hub" }}
# Base du Hub : pg-saas (grappe Patroni, entree 172.26.64.1:15432, base hub, role hub). Migration du 09/11/2026 (plan §21).
# DATABASE_URL composee depuis HUB_DATABASE_* (defauts = pg-saas) : une bascule change une cle, pas ce fichier.
{{ $dbMode := or .HUB_DATABASE_MODE.Value "pg-saas" }}
{{ $dbUser := or .HUB_DATABASE_USER.Value "hub" }}
{{ $dbHost := or .HUB_DATABASE_HOST.Value "172.26.64.1" }}
{{ $dbPort := or .HUB_DATABASE_PORT.Value "15432" }}
{{ $dbName := or .HUB_DATABASE_NAME.Value "hub" }}
{{ $dbSchema := or .HUB_DATABASE_SCHEMA.Value "hub_app" }}
HUB_DATABASE_MODE={{ $dbMode }}
HUB_DATABASE_USER={{ $dbUser }}
HUB_DATABASE_HOST={{ $dbHost }}
HUB_DATABASE_PORT={{ $dbPort }}
HUB_DATABASE_NAME={{ $dbName }}
HUB_DATABASE_SCHEMA={{ $dbSchema }}
DATABASE_URL=postgresql://{{ $dbUser }}:{{ .PG_SAAS_PASSWORD }}@{{ $dbHost }}:{{ $dbPort }}/{{ $dbName }}?schema={{ $dbSchema }}
# Flow d'essai réel : allumé (go de Robert). Défaut 1 si la clé est absente ; 0 coupe.
# Couper : nomad/jobs/hub TRIAL_MACHINE_ENABLED=0 (bloc complet, stdin, -check-index), puis rendre le job.
TRIAL_MACHINE_ENABLED={{ or .TRIAL_MACHINE_ENABLED.Value "1" }}
AUTH_SECRET={{ .HUB_AUTH_SECRET }}
ADMIN_SECRET={{ .ADMIN_SECRET }}
CRON_SECRET={{ .CRON_SECRET }}
FLUX_COOKIE_KEY={{ .FLUX_COOKIE_KEY }}
# Trousseau des jetons OAuth au repos (VER-290, docs/JETONS-AU-REPOS.md) : <id>:<clé>[,…], la première chiffre. Absente = refus net.
JETONS_CLES={{ .JETONS_CLES }}
{{ with nomadVar "nomad/jobs/hub/stack" }}CRM_HUB_API_SECRET={{ .CRM_HUB_API_SECRET }}{{ end }}
# Invitations demandées par Mail (POST /api/invitations/create) : perdue à la bascule Nomad, 503 en prod jusqu'au 24/11. Variable de
# la TÂCHE hub : ni les ateliers ni le moteur des programmes ne peuvent la lire.
{{ with nomadVar "nomad/jobs/hub/stack/hub" }}HUB_INVITATION_SECRET_NOTIFUSE={{ .HUB_INVITATION_SECRET_NOTIFUSE }}{{ end }}
{{ with .ACADEMY_HUB_API_SECRET }}ACADEMY_HUB_API_SECRET={{ .Value }}{{ end }}
{{ with .BUILDER_API_URL }}BUILDER_API_URL={{ .Value }}{{ end }}
{{ with .BUILDER_HUB_API_SECRET }}BUILDER_HUB_API_SECRET={{ .Value }}{{ end }}
{{ with .ATELIER_SECRET }}ATELIER_SECRET={{ .Value }}{{ end }}
SESSION_HINT_SECRET={{ .SESSION_HINT_SECRET }}
GOOGLE_OAUTH_CLIENT_ID={{ .GOOGLE_OAUTH_CLIENT_ID }}
GOOGLE_OAUTH_CLIENT_SECRET={{ .GOOGLE_OAUTH_CLIENT_SECRET }}
MICROSOFT_OAUTH_CLIENT_ID={{ .MICROSOFT_OAUTH_CLIENT_ID }}
MICROSOFT_OAUTH_CLIENT_SECRET={{ .MICROSOFT_OAUTH_CLIENT_SECRET }}
ANALYTICS_TRACK_KEY={{ .ANALYTICS_TRACK_KEY }}
MCP_SIGNING_JWK={{ .MCP_SIGNING_JWK }}
GOOGLE_MAIL_CLIENT_ID={{ .GOOGLE_MAIL_CLIENT_ID }}
GOOGLE_MAIL_CLIENT_SECRET={{ .GOOGLE_MAIL_CLIENT_SECRET }}
{{ with .INTEG_GOOGLE_CLIENT_ID }}INTEG_GOOGLE_CLIENT_ID={{ .Value | toJSON }}{{ end }}
{{ with .INTEG_GOOGLE_CLIENT_SECRET }}INTEG_GOOGLE_CLIENT_SECRET={{ .Value | toJSON }}{{ end }}
{{ with .INTEG_MICROSOFT_CLIENT_ID }}INTEG_MICROSOFT_CLIENT_ID={{ .Value | toJSON }}{{ end }}
{{ with .INTEG_MICROSOFT_CLIENT_SECRET }}INTEG_MICROSOFT_CLIENT_SECRET={{ .Value | toJSON }}{{ end }}
{{ with .INTEG_INFOMANIAK_CLIENT_ID }}INTEG_INFOMANIAK_CLIENT_ID={{ .Value | toJSON }}{{ end }}
{{ with .INTEG_INFOMANIAK_CLIENT_SECRET }}INTEG_INFOMANIAK_CLIENT_SECRET={{ .Value | toJSON }}{{ end }}
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY={{ .STRIPE_PUBLISHABLE_KEY_LIVE }}
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY_LIVE={{ .STRIPE_PUBLISHABLE_KEY_LIVE }}
STRIPE_SECRET_KEY={{ .STRIPE_SECRET_KEY_LIVE }}
STRIPE_SECRET_KEY_LIVE={{ .STRIPE_SECRET_KEY_LIVE }}
STRIPE_WEBHOOK_SECRET={{ .STRIPE_WEBHOOK_SECRET_LIVE }}
STRIPE_WEBHOOK_SECRET_LIVE={{ .STRIPE_WEBHOOK_SECRET_LIVE }}
NOTIFUSE_SECRET_KEY={{ .NOTIFUSE_SECRET_KEY }}
NOTIFUSE_ROOT_EMAIL={{ .NOTIFUSE_ROOT_EMAIL }}
NOTIFUSE_HUB_API_SECRET={{ .NOTIFUSE_HUB_API_SECRET }}
NOTIFUSE_HUB_WEBHOOK_SECRET={{ .NOTIFUSE_HUB_WEBHOOK_SECRET }}
NOTIFUSE_WEBHOOK_TOKEN={{ .NOTIFUSE_WEBHOOK_TOKEN }}
# Rotation sans coupure (VER-251) : le Hub signe avec HUB_API_SECRET dès qu'il est posé, et vérifie encore l'ancien nom.
{{ with .PROSPECTION_HUB_API_SECRET }}PROSPECTION_HUB_API_SECRET={{ .Value }}{{ end }}
{{ with .PROSPECTION_TENANT_API_SECRET }}PROSPECTION_TENANT_API_SECRET={{ .Value }}{{ end }}
{{/* Apps ouvertes par leur entrée OIDC plutôt que par le rebond (lib/apps/lien-app.ts), une fois leur bascule prouvée. */}}
{{ with .APPS_OIDC }}APPS_OIDC={{ .Value }}{{ end }}
{{/* Coffre clients (VER-284, docs/COFFRE.md) : Worker coffre-clients ; absent = modules en repli sur leurs colonnes, écran du coffre fermé. */}}
{{ with .COFFRE_WORKER_URL }}COFFRE_WORKER_URL={{ .Value }}{{ end }}
{{ with .COFFRE_ALERTE_SECRET }}COFFRE_ALERTE_SECRET={{ .Value }}{{ end }}
{{/* Seconds secrets, acceptés en ENTRÉE seulement pendant un renouvellement (lib/hmac/secrets-entrants.ts, 32 caractères au moins). */}}
{{ with .NOTIFUSE_HUB_API_SECRET_SECOND }}NOTIFUSE_HUB_API_SECRET_SECOND={{ .Value }}{{ end }}
{{ with .PROSPECTION_HUB_API_SECRET_SECOND }}PROSPECTION_HUB_API_SECRET_SECOND={{ .Value }}{{ end }}
{{ with .ANALYTICS_HUB_API_SECRET_SECOND }}ANALYTICS_HUB_API_SECRET_SECOND={{ .Value }}{{ end }}
{{ with .ACADEMY_HUB_API_SECRET_SECOND }}ACADEMY_HUB_API_SECRET_SECOND={{ .Value }}{{ end }}
{{ with .BUILDER_HUB_API_SECRET_SECOND }}BUILDER_HUB_API_SECRET_SECOND={{ .Value }}{{ end }}
{{ with .CRM_HUB_API_SECRET_SECOND }}CRM_HUB_API_SECRET_SECOND={{ .Value }}{{ end }}
PROSPECTION_WEBHOOK_TOKEN={{ .PROSPECTION_WEBHOOK_TOKEN }}
ANALYTICS_HUB_API_SECRET={{ .ANALYTICS_HUB_API_SECRET }}
BREVO_API_KEY={{ .BREVO_API_KEY }}
NEXT_PUBLIC_GTM_ID={{ .GTM_ID_APP_VERIDIAN }}
{{ end }}
{{/* Fournisseur « Veridian » du chat natif de Twenty : Variable partagée avec le CRM (infra, ACL lecture hub/crm). */}}
{{ with nomadVar "veridian/ia-identite" }}IA_IDENTITE_SECRET={{ .secret }}
IA_FOURNISSEUR_CLE={{ .cle_instance }}{{ end }}
{{/* Même fournisseur, pour Veridian Builder (émetteur veridian-builder) : clés optionnelles de nomad/jobs/hub, absentes = refusé. */}}
{{ with nomadVar "nomad/jobs/hub" }}{{ with .IA_FOURNISSEUR_CLE_BUILDER }}IA_FOURNISSEUR_CLE_BUILDER={{ .Value }}{{ end }}
{{ with .IA_IDENTITE_SECRET_BUILDER }}IA_IDENTITE_SECRET_BUILDER={{ .Value }}{{ end }}{{ end }}
EOH
      }
      # Ateliers par tenant (décision A) : « hub-atelier-<t8> http://adresse:port » par ligne, relu à chaque appel
      # (un redéploiement d'un atelier ne relance jamais le Hub).
      template {
        destination = "local/ateliers"
        change_mode = "noop"
        data        = "{{ range nomadServices }}{{ if .Name | regexMatch \"^hub-atelier-[0-9a-f]{8}$\" }}{{ $n := .Name }}{{ range nomadService .Name }}{{ $n }} http://{{ .Address }}:{{ .Port }}\n{{ end }}{{ end }}{{ end }}"
      }
      # Moteur des programmes (porte MCP) : adresse relue à chaque programme, un redéploiement ne relance jamais le Hub.
      template {
        destination = "local/programme"
        change_mode = "noop"
        data        = "{{ range nomadService \"hub-programme\" }}http://{{ .Address }}:{{ .Port }}\n{{ end }}"
      }
      resources {
        cpu        = 500
        # 08/11 : reservation = memoire non reprenable mesuree (203 Mio) + 50 %, plafond = pointe (284 Mio) x 2,7.
        # Avant : 7000 Mio de plafond, une fuite du Hub pouvait avaler ovh-prod et tout ce qui y tourne.
        memory     = 320
        memory_max = 768
      }
    }

    # ---- hub-oidc (oidc-provider, port 3300) : même image, autre point d'entrée. Les règles d'identité restent au Hub, qu'elle
    # interroge sur http://127.0.0.1:3000 (réseau du groupe). Clés dérivées d'AUTH_SECRET et de MCP_SIGNING_JWK ;
    # jetons au repos sous JETONS_CLES (VER-290). Stockage : pg-saas, hub_app.oidc_payloads et oidc_clients, rendu exactement comme pour la tâche hub.
    task "hub-oidc" {
      driver         = "docker"
      user           = "nextjs"
      shutdown_delay = "30s"
      kill_timeout   = "15s"
      config {
        image           = "ghcr.io/christ-roy/veridian-hub:${var.image_tag}"
        init            = true
        ports           = ["oidc"]
        command         = "node"
        args            = ["/opt/oidc/serveur.mjs"]
        security_opt    = ["no-new-privileges:true"]
        readonly_rootfs = true
        cap_drop        = ["ALL"]
        labels = {
          "site.veridian.job"   = "${NOMAD_JOB_NAME}"
          "site.veridian.group" = "${NOMAD_GROUP_NAME}"
          "site.veridian.task"  = "${NOMAD_TASK_NAME}"
          "site.veridian.node"  = "${node.unique.name}"
          "site.veridian.tier"  = "saas-prod"
          "site.veridian.app"   = "hub-oidc"
        }
      }
      template {
        destination = "secrets/oidc.env"
        perms       = "600"
        # noop (11/12) : sans lui, toute écriture dans la Variable redémarrait les deux copies EN MÊME TEMPS (coupure mesurée à 18:02).
        # Une clé posée s'applique au déploiement suivant, ou tout de suite par scripts/redemarrer-roulant.sh (une copie à la fois).
        change_mode = "noop"
        env         = true
        data        = <<EOH
NODE_ENV=production
OIDC_PORT=3300
OIDC_EMETTEUR=https://app.veridian.site/oidc
OIDC_HUB_URL=http://127.0.0.1:3000
OIDC_HUB_PUBLIC=https://app.veridian.site
{{ with nomadVar "nomad/jobs/hub" }}
{{ $dbMode := or .HUB_DATABASE_MODE.Value "pg-saas" }}
{{ $dbUser := or .HUB_DATABASE_USER.Value "hub" }}
{{ $dbHost := or .HUB_DATABASE_HOST.Value "172.26.64.1" }}
{{ $dbPort := or .HUB_DATABASE_PORT.Value "15432" }}
{{ $dbName := or .HUB_DATABASE_NAME.Value "hub" }}
{{ $dbSchema := or .HUB_DATABASE_SCHEMA.Value "hub_app" }}
HUB_DATABASE_MODE={{ $dbMode }}
HUB_DATABASE_USER={{ $dbUser }}
HUB_DATABASE_HOST={{ $dbHost }}
HUB_DATABASE_PORT={{ $dbPort }}
HUB_DATABASE_NAME={{ $dbName }}
HUB_DATABASE_SCHEMA={{ $dbSchema }}
DATABASE_URL=postgresql://{{ $dbUser }}:{{ .PG_SAAS_PASSWORD }}@{{ $dbHost }}:{{ $dbPort }}/{{ $dbName }}?schema={{ $dbSchema }}
AUTH_SECRET={{ .HUB_AUTH_SECRET }}
MCP_SIGNING_JWK={{ .MCP_SIGNING_JWK }}
JETONS_CLES={{ .JETONS_CLES }}
{{ end }}
EOH
      }
      resources {
        cpu        = 100
        memory     = 96
        memory_max = 256
      }
    }
  }
  # ---- Ateliers « Mon IA » PAR TENANT (docs/MON-IA.md ; décision A de la parente, 23/11 : jamais les jetons de deux
  # clients dans un même conteneur, plus d'atelier commun depuis D2). Le binaire officiel Claude Code pour les clients
  # connectés avec leur abonnement : même image que le Hub, autre point d'entrée, aucun secret du Hub, aucun outil
  # intégré, sortie par le proxy à liste blanche (Anthropic seulement). Un groupe, un volume hôte (hub-atelier-<t8>,
  # créé et sauvegardé par l'infra : nomad-veridian scripts/hub-ateliers.py) et un service (hub-atelier-<t8>) par
  # tenant ouvert. Liste versionnée : local.ateliers. Ouvrir un tenant = `hub-ateliers.py ouvrir` (infra) puis
  # l'ajouter ici ; le Hub route vers le service du tenant, jamais vers un autre.
  dynamic "group" {
    for_each = local.ateliers
    labels   = ["atelier-${group.value}"]
    content {
      count = 1

      # Sonde de sortie (ADR-033) : une allocation en échec est replacée vite, sans fin (défaut Nomad : 30 s puis
      # tentatives bornées). Gabarit des relais mail, éprouvé sur dragonair.
      reschedule {
        delay          = "10s"
        delay_function = "exponential"
        max_delay      = "10m"
        unlimited      = true
      }

      update {
        max_parallel     = 1
        min_healthy_time = "10s"
        healthy_deadline = "5m"
        # Un retour arrière de Nomad porte sur le JOB entier : un atelier en panne défaisait le déploiement du Hub déjà promu
        # (éprouvé le 24/11). Seul le groupe stack revient en arrière.
        auto_revert      = false
      }

      # Sur rise, à l'écart de la prod du Hub : le volume hub-atelier-<t8> y vit (créé par l'infra,
      # nomad-veridian scripts/hub-ateliers.py, 0700, propriétaire 1001:1001 = nextjs:nodejs).
      constraint {
        attribute = "${node.unique.name}"
        value     = "veridian-rise-01"
      }

      volume "atelier" {
        type            = "host"
        source          = "hub-atelier-${group.value}"
        access_mode     = "single-node-single-writer"
        attachment_mode = "file-system"
      }

      # Réseau CNI dédié « atelier » (pont atelier0, 172.31.250.0/24, nomad-veridian nodes/atelier/) : le pare-feu
      # nftables veridian_atelier de rise n'y laisse sortir que DNS 1.1.1.1/9.9.9.9, le HTTPS public (Anthropic est
      # derrière un CDN ; la liste par nom, c'est hub-atelier-proxy) et le Hub sur ses ports dynamiques ; en entrée,
      # seuls le Hub et l'hôte (check de santé). Prouvé par l'infra le 22/11, 14 cas sur 14.
      network {
        mode = "cni/atelier"
        port "atelier" {
          to           = 3100
          host_network = "tailscale"
        }
        # Le résolveur de rise (127.0.0.53) est injoignable depuis le conteneur, et le pare-feu n'autorise que ces deux-là.
        dns {
          servers = ["1.1.1.1", "9.9.9.9"]
        }
      }

      service {
        name     = "hub-atelier-${group.value}"
        provider = "nomad"
        port     = "atelier"
        tags     = ["traefik.enable=false"]
        check {
          type     = "http"
          path     = "/sante"
          interval = "15s"
          timeout  = "5s"
        }
      }

      task "hub-atelier" {
        driver = "docker"
        user   = "nextjs"
        config {
          image           = "ghcr.io/christ-roy/veridian-hub:${var.image_tag_rise}"
          init            = true
          ports           = ["atelier"]
          command         = "node"
          args            = ["/opt/atelier/serveur.mjs"]
          security_opt    = ["no-new-privileges:true"]
          readonly_rootfs = true
          cap_drop        = ["ALL"]
          labels = {
            "site.veridian.job"   = "${NOMAD_JOB_NAME}"
            "site.veridian.group" = "${NOMAD_GROUP_NAME}"
            "site.veridian.task"  = "${NOMAD_TASK_NAME}"
            "site.veridian.node"  = "${node.unique.name}"
            "site.veridian.tier"  = "saas-prod"
            "site.veridian.app"   = "hub-atelier"
          }
          mount {
            type     = "tmpfs"
            target   = "/tmp"
            readonly = false
            tmpfs_options { size = 134217728 }
          }
        }
        volume_mount {
          volume      = "atelier"
          destination = "/data/atelier"
        }
        template {
          destination = "secrets/atelier.env"
          perms       = "600"
          env         = true
          change_mode = "restart"
          data        = <<EOH
  NODE_ENV=production
  ATELIER_PORT=3100
  ATELIER_DONNEES=/data/atelier
  ATELIER_PROXY=http://127.0.0.1:3128
  # Fusible de capacité : un client par atelier (pas d'enfermement par processus sur nos nœuds, docs/MON-IA.md).
  ATELIER_CLIENTS_MAX=1
  ATELIER_HUB_URL_FICHIER=/local/hub-url
  # Clé de CET atelier, jamais le secret maître (chasse sécu, 30/11) : sha256("<maître>:<t8>"), comme cleAtelier (lib/ia/atelier.ts).
  {{ with nomadVar "nomad/jobs/hub" }}{{ with .ATELIER_SECRET }}ATELIER_SECRET={{ printf "%s:%s" .Value "${group.value}" | sha256Hex }}{{ end }}{{ end }}
  EOH
        }
        # Adresses du Hub, relues à chaque appel : l'adresse publique d'abord, puis les copies internes (une par ligne, la première
        # qui répond sert). Depuis le filtre de sortie de la nuit du 29 au 30/11, les adresses internes ne répondaient plus et
        # chaque outil de « Mon IA » rendait « hub injoignable » (Robert, Analytics, 30/11 ; dernier outil reçu la veille à 21:16).
        template {
          destination = "local/hub-url"
          change_mode = "noop"
          data        = "https://app.veridian.site\n{{ range nomadService \"hub\" }}http://{{ .Address }}:{{ .Port }}\n{{ end }}"
        }
        resources {
          cpu        = 300
          # ~150 Mio par tour actif (binaire mesuré au repos le 22/11), 4 tours simultanés au plus (atelier/regles.mjs).
          memory     = 48
          memory_max = 1024
        }
      }

      # Proxy de sortie (atelier/proxy.mjs) : seuls api.anthropic.com, claude.ai, claude.com, platform.claude.com.
      task "hub-atelier-proxy" {
        driver = "docker"
        user   = "nextjs"
        lifecycle {
          hook    = "prestart"
          sidecar = true
        }
        config {
          image           = "ghcr.io/christ-roy/veridian-hub:${var.image_tag_rise}"
          init            = true
          command         = "node"
          args            = ["/opt/atelier/proxy.mjs"]
          security_opt    = ["no-new-privileges:true"]
          readonly_rootfs = true
          cap_drop        = ["ALL"]
          labels = {
            "site.veridian.job"   = "${NOMAD_JOB_NAME}"
            "site.veridian.group" = "${NOMAD_GROUP_NAME}"
            "site.veridian.task"  = "${NOMAD_TASK_NAME}"
            "site.veridian.node"  = "${node.unique.name}"
            "site.veridian.tier"  = "saas-prod"
            "site.veridian.app"   = "hub-atelier"
          }
        }
        resources {
          cpu        = 50
          memory     = 32
          memory_max = 64
        }
      }

      # Sonde de sortie (ADR-033) : la sortie du réseau atelier perdue (règle CNI ou pare-feu), l'allocation échoue et
      # Nomad la replace avec un réseau neuf. Pas de tâche planifiée. Deux noms de la liste blanche de sortie (30/11 : la liste
      # blanche d'atelier-sortie répond NXDOMAIN à tout autre nom ; one.one.one.one tuait l'atelier de Robert), trois échecs
      # consécutifs, trois relances (deux secondes de DNS perdues ne tuent plus l'atelier). Mêmes paramètres que les relais mail (éprouvés sur dragonair, plan/INFRA-CIBLE.md 4.1.6).
      task "hub-atelier-sonde-sortie" {
        driver = "docker"
        restart {
          attempts = 3
          interval = "10m"
          delay    = "5s"
          mode     = "fail"
        }
        config {
          image        = "busybox:1.36.1@sha256:73aaf090f3d85aa34ee199857f03fa3a95c8ede2ffd4cc2cdb5b94e566b11662"
          command      = "sh"
          args         = ["-c", "sleep 10; k=0; while :; do if timeout 3 nslookup -type=a api.anthropic.com 1.1.1.1 >/dev/null 2>&1 || timeout 3 nslookup -type=a app.veridian.site 9.9.9.9 >/dev/null 2>&1; then k=0; else k=$((k+1)); echo \"sortie KO ($k)\"; fi; [ $k -ge 3 ] && { echo 'sortie perdue : echec pour replanifier'; exit 1; }; sleep 5; done"]
          security_opt = ["no-new-privileges:true"]
          cap_drop     = ["ALL"]
          labels = {
            "site.veridian.job"   = "${NOMAD_JOB_NAME}"
            "site.veridian.group" = "${NOMAD_GROUP_NAME}"
            "site.veridian.task"  = "${NOMAD_TASK_NAME}"
            "site.veridian.node"  = "${node.unique.name}"
            "site.veridian.tier"  = "saas-prod"
            "site.veridian.app"   = "hub-atelier"
          }
        }
        resources {
          cpu        = 10
          memory     = 32
          memory_max = 32
        }
      }
    }
  }

  # ---- Mode programme de la porte MCP (docs/CONTRAT-MCP.md) : le code d'un client, écrit par un modèle, tourne ici et
  # nulle part ailleurs. `moteur` n'a PAS de réseau (network_mode none), aucun secret, rootfs en lecture seule ; chaque
  # programme y est un processus neuf, en chroot, sous un uid réservé. `passerelle` a le réseau et ne fait que transporter :
  # elle vérifie la signature ES256 du Hub par sa clé publique. Éprouvé par scripts/epreuve-programme.sh (exécuteur
  # compromis : rien à lire). Loin du nœud du Hub : une boucle infinie ne lui prend rien.
  group "programme" {
    count = 1

    update {
      max_parallel     = 1
      min_healthy_time = "10s"
      healthy_deadline = "5m"
      # Une panne du moteur n'annule pas un déploiement du Hub : l'outil dit « indisponible ».
      health_check     = "task_states"
      auto_revert      = false
    }

    reschedule {
      delay          = "10s"
      delay_function = "exponential"
      max_delay      = "10m"
      unlimited      = true
    }

    constraint {
      attribute = "${node.unique.name}"
      value     = "veridian-rise-01"
    }

    network {
      mode = "bridge"
      port "programme" {
        to           = 3200
        host_network = "tailscale"
      }
    }

    service {
      name     = "hub-programme"
      provider = "nomad"
      port     = "programme"
      tags     = ["traefik.enable=false"]
      check {
        type     = "http"
        path     = "/sante"
        interval = "15s"
        timeout  = "5s"
      }
    }

    task "hub-programme-moteur" {
      driver = "docker"
      # root dans le conteneur, réduit à quatre capacités : entrer en chroot, changer d'uid, tuer. Sans réseau ni secret.
      user   = "root"
      lifecycle {
        hook    = "prestart"
        sidecar = true
      }
      config {
        image           = "ghcr.io/christ-roy/veridian-hub:${var.image_tag_rise}"
        init            = true
        command         = "node"
        args            = ["/opt/programme/superviseur.mjs"]
        network_mode    = "none"
        security_opt    = ["no-new-privileges:true"]
        readonly_rootfs = true
        cap_drop        = ["ALL"]
        cap_add         = ["SETUID", "SETGID", "SYS_CHROOT", "KILL"]
        pids_limit      = 256
        ulimit {
          nproc = "64:64"
          fsize = "0:0"
          core  = "0:0"
        }
        labels = {
          "site.veridian.job"   = "${NOMAD_JOB_NAME}"
          "site.veridian.group" = "${NOMAD_GROUP_NAME}"
          "site.veridian.task"  = "${NOMAD_TASK_NAME}"
          "site.veridian.node"  = "${node.unique.name}"
          "site.veridian.tier"  = "saas-prod"
          "site.veridian.app"   = "hub-programme"
        }
      }
      resources {
        cpu        = 200
        # 4 programmes au plus, ~60 Mio chacun à vide, 64 Mo de tas QuickJS et 1 Mo par réponse.
        memory     = 128
        memory_max = 1024
      }
    }

    task "hub-programme-passerelle" {
      driver = "docker"
      user   = "nextjs"
      config {
        image           = "ghcr.io/christ-roy/veridian-hub:${var.image_tag_rise}"
        init            = true
        ports           = ["programme"]
        command         = "node"
        args            = ["/opt/programme/passerelle.mjs"]
        security_opt    = ["no-new-privileges:true"]
        readonly_rootfs = true
        cap_drop        = ["ALL"]
        labels = {
          "site.veridian.job"   = "${NOMAD_JOB_NAME}"
          "site.veridian.group" = "${NOMAD_GROUP_NAME}"
          "site.veridian.task"  = "${NOMAD_TASK_NAME}"
          "site.veridian.node"  = "${node.unique.name}"
          "site.veridian.tier"  = "saas-prod"
          "site.veridian.app"   = "hub-programme"
        }
      }
      env {
        NODE_ENV           = "production"
        PROGRAMME_EMETTEUR = "https://app.veridian.site"
      }
      template {
        destination = "local/hub-url"
        change_mode = "noop"
        data        = "https://app.veridian.site\n{{ range nomadService \"hub\" }}http://{{ .Address }}:{{ .Port }}\n{{ end }}"
      }
      resources {
        cpu    = 50
        memory = 64
      }
    }
  }
}
