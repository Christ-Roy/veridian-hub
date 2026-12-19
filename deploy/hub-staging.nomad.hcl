# hub-staging — stack Next.js hub (staging) sur ovh-dev, servie via l'ingress bastion.
# Privé Tailscale : middleware internal-only (ipAllowList 100.64/10) → 403 hors tailnet.
#
# DB : Postgres simple `hub-staging-db` sur node02 (depot nomad-veridian, jobs/saas-staging/),
# sans HA ni sauvegarde : c'est un banc. Le Patroni a ete archive le 2026-11-06.
# L'app garde DATABASE_URL=...@127.0.0.1:5432/... : le sidecar HAProxy (task "pgproxy")
# retrouve la base par nomadService et absorbe un changement de noeud.
#
# Rollback DB co-localisée : ~/nomad-veridian/jobs/hub-staging.nomad.hcl.rollback
# Secrets = Nomad var nomad/jobs/hub-staging (env réels du container staging dev).
#
# SOURCE DE VÉRITÉ GITOPS (dans CE repo). La CI injecte var image_tag
# (staging-<sha7>) puis `nomad job plan`→`run`. Canon : Prospection deploy/README.md.

variable "image_tag" {
  type        = string
  description = "Tag immuable de l'image ghcr.io/christ-roy/veridian-hub staging (injecté par la CI)."
  default     = "staging-59985dd"
}

job "hub-staging" {
  datacenters = ["veridian-eu"]
  type        = "service"
  priority    = 30 # bande 30 : staging, jetable sous contention. cf plan/POLICY-PRIORITES.md (nomad-veridian).
  # 50 = valeur du defaut Nomad, donc le niveau d'un client payant : a 50 ce banc
  # d'essai n'etait jamais preempte par la prod (Nomad ne preempte qu'a 10 points
  # d'ecart). Corrige le 2026-09-07 (ROB-60).

  # veridian-contract:start
  # veridian.contract.version=1
  # veridian.managed_by=repo
  # veridian.environment=staging
  # veridian.tier=saas-staging
  # veridian.criticality=C
  # veridian.owner=platform
  # veridian.objective=internal-99.0
  # veridian.rto_minutes=30
  # veridian.rpo_minutes=1440
  # veridian.state=stateless
  # veridian.mobility=sablier
  # veridian.preemptible=true
  # veridian.production_job=hub
  # veridian.promotion_policy=non-production
  # veridian-contract:end

  group "stack" {
    count = 1

    # Le routeur permanent Sablier de l'ingress pointe sur le port fixe 19096.
    # Cette meta autorise Sablier à endormir/réveiller uniquement l'app.
    meta = { "sablier.enable" = "true" }

    # Stratégie de déploiement (canon Prospection). healthy_deadline large
    # (1er pull image sans cache) + auto_revert (restaure la dernière version
    # saine si le deploy n'atteint jamais healthy).
    update {
      healthy_deadline  = "15m"
      progress_deadline = "20m"
      min_healthy_time  = "15s"
      auto_revert       = true
    }

    # Épinglé à ovh-dev (là où tournait la stack ; DB désormais dans le cluster Patroni).
    constraint {
      attribute = "${meta.provider}"
      value     = "ovh-dev"
    }

    restart {
      attempts = 10
      interval = "10m"
      delay    = "15s"
      mode     = "delay"
    }

    network {
      mode = "bridge"
      # host_network tailscale : le port CNI bind sur l'IP Tailscale du nœud uniquement
      # → app injoignable en public (bypass ipAllowList impossible), Traefik route via Tailscale.
      port "http" {
        static       = 19096
        to           = 3000
        host_network = "tailscale"
      }
    }

    service {
      name     = "hub-staging"
      provider = "nomad"
      port     = "http"
      # Le routing vit dans ingress.nomad.hcl avec un service @file permanent.
      # Un second routeur @nomad contournerait Sablier et recréerait du drift.
      tags = ["traefik.enable=false"]
      check {
        type     = "http"
        path     = "/api/health"
        interval = "5s"
        timeout  = "5s"
      }
    }

    # ---- pgproxy (HAProxy sidecar → la base `hub-staging-db`) ----
    # Écoute 127.0.0.1:5432 dans le netns du groupe ; l'app tape localhost:5432.
    task "hub-staging-pgproxy" {
      driver = "docker"
      config {
        # Durcissement Unix : empeche un processus non privilegie d'elever ses
        # droits via un binaire setuid. C'est le maillon entre « shell dans le
        # conteneur » et « root sur l'hote ». N'affecte PAS un processus qui
        # ABANDONNE ses droits au demarrage, seulement celui qui en gagne.
        security_opt = ["no-new-privileges:true"]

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
          "site.veridian.tier"  = "saas-staging"
          "site.veridian.app"   = "hub"
        }
        image   = "haproxy:3.0-alpine"
        command = "haproxy"
        args    = ["-f", "/local/haproxy.cfg"]
      }
      template {
        destination = "local/haproxy.cfg"
        change_mode = "restart"
        data        = <<EOH
global
    maxconn 200
    log stdout format raw local0 info

defaults
    log global
    mode tcp
    option tcplog
    retries 2
    timeout connect 5s
    timeout client 30m
    timeout server 30m
    timeout check 5s

listen postgres
    bind 127.0.0.1:5432
    default-server inter 3s fall 2 rise 2 on-marked-down shutdown-sessions
{{ range $index, $service := nomadService "hub-staging-db" }}
    server db-{{ $index }} {{ $service.Address }}:{{ $service.Port }} check
{{ end }}
EOH
      }
      resources {
        # Pics 7 j observés : 4 MHz / 11 MiB.
        cpu        = 50
        memory     = 64
        memory_max = 128
      }
    }

    # ---- hub (Next.js, port 3000) ----
    task "hub-staging" {
      driver = "docker"
      config {
        # Durcissement Unix : empeche un processus non privilegie d'elever ses
        # droits via un binaire setuid. C'est le maillon entre « shell dans le
        # conteneur » et « root sur l'hote ». N'affecte PAS un processus qui
        # ABANDONNE ses droits au demarrage, seulement celui qui en gagne.
        security_opt = ["no-new-privileges:true"]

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
          "site.veridian.tier"  = "saas-staging"
          "site.veridian.app"   = "hub"
        }
        image = "ghcr.io/christ-roy/veridian-hub:${var.image_tag}"
        ports = ["http"]
      }
      template {
        destination = "secrets/hub.env"
        perms       = "600" # I07 : sans ca Nomad ecrit en 644, lisible par tout compte local du noeud. Sur ovh-dev le compte staging-deploy est dans le groupe docker, ce n est pas theorique. Mesure du 2026-09-23.
        env         = true
        data        = <<EOH
NODE_ENV=production
PORT=3000
HOSTNAME=0.0.0.0
NEXT_TELEMETRY_DISABLED=1
AUTH_TRUST_HOST=true
DEPLOY_ENV=staging
CRM_RETRAIT_FUSIBLE=0
PROGRAMME_FICHIER=/local/programme
# Rôle d'organisation porté aux apps (§5.22) : staging ouvert.
ROLE_PORTE=tous
# Lecture d'activité (§5.19.6) : fermée.
ACTIVITE_ORGANISATIONS=
# Cibles de la délégation qui ont dit « garde servie » (lib/delegation/paires.ts) : crm-staging, 24/11.
DELEGATION_CIBLES=crm,notifuse,prospection,academy
# Le CRM agit lui-même dans Mail et Prospection (appelant en staging, 25/11).
DELEGATION_SOURCES=crm
# F3 (§2.3) : une réponse reçue dans Mail devient une tâche au CRM. Organisations MARQUÉES de test seulement ; garde du CRM servie en staging (25/11).
DELEGATION_EVENEMENTS=notifuse>crm@test
# Signature des appels du Hub vers les apps (lib/hmac/signature-hub.ts) : v2 (méthode, chemin, query, empreinte du corps, usage unique) pour
# les apps listées, v1 ailleurs. Mail vérifie la v2 depuis bd3e66dc (mesuré le 26/11 : v2 200, rejeu 401, autre query 401). N'ajouter une app
# qu'une fois sa vérification v2 servie et mesurée. Retour arrière : vider, puis déployer.
HMAC_V2_APPS=notifuse,crm
OAUTH_TEST_PROVIDER=true
# Administrateurs de plateforme, par hub_user_id (VER-263). L'autre ligne ne sert qu'aux rapports.
PLATFORM_ADMINS=03edb21f-4560-4698-987b-37b5f4d230d1,e2e45000-0000-4000-8000-000000000045
ADRESSES_OPERATEUR=brunon5robert@gmail.com,robert.brunon@veridian.site

AUTH_URL=https://hub.staging.veridian.site
NEXTAUTH_URL=https://hub.staging.veridian.site
NEXT_PUBLIC_SITE_URL=https://hub.staging.veridian.site
DASHBOARD_SITE_URL=https://hub.staging.veridian.site
DOMAIN=hub.staging.veridian.site
LANDING_ORIGIN=https://veridian.site

NEXT_PUBLIC_NOTIFUSE_URL=https://notifuse.staging.veridian.site
NEXT_PUBLIC_NOTIFUSE_API_URL=https://notifuse.staging.veridian.site/api/v1
NOTIFUSE_API_URL=https://notifuse.staging.veridian.site
NOTIFUSE_API_ENDPOINT=https://notifuse.staging.veridian.site

NEXT_PUBLIC_PROSPECTION_URL=https://prospection.staging.veridian.site
PROSPECTION_API_URL=https://prospection.staging.veridian.site
PROSPECTION_INTERNAL_URL=https://prospection.staging.veridian.site

ANALYTICS_API_URL=https://analytics-rybbit.staging.veridian.site
CRM_API_URL=https://crm.staging.veridian.site

{{ with nomadVar "nomad/jobs/hub-staging" }}
# DB → sidecar HAProxy local qui pointe la base du banc. Comme en
# prod, DATABASE_URL est construite depuis un contrat d'endpoint stable et non
# recopiée comme URL opaque. Le fallback garde le sidecar local actuel ; un futur
# proxy/service HA se câble par `HUB_DATABASE_*` sans changer le code applicatif.
{{ $dbUser := or .HUB_DATABASE_USER.Value "hub" }}
{{ $dbHost := or .HUB_DATABASE_HOST.Value "127.0.0.1" }}
{{ $dbPort := or .HUB_DATABASE_PORT.Value "5432" }}
{{ $dbName := or .HUB_DATABASE_NAME.Value "hub" }}
{{ $dbSchema := or .HUB_DATABASE_SCHEMA.Value "hub_app" }}
HUB_DATABASE_MODE={{ or .HUB_DATABASE_MODE.Value "single-haproxy" }}
HUB_DATABASE_SERVICE_NAME={{ or .HUB_DATABASE_SERVICE_NAME.Value "hub-staging-db" }}
HUB_DATABASE_USER={{ $dbUser }}
HUB_DATABASE_HOST={{ $dbHost }}
HUB_DATABASE_PORT={{ $dbPort }}
HUB_DATABASE_NAME={{ $dbName }}
HUB_DATABASE_SCHEMA={{ $dbSchema }}
DATABASE_URL=postgresql://{{ $dbUser }}:{{ .HUB_DB_PASSWORD }}@{{ $dbHost }}:{{ $dbPort }}/{{ $dbName }}?schema={{ $dbSchema }}
AUTH_SECRET={{ .AUTH_SECRET }}
ADMIN_SECRET={{ .ADMIN_SECRET }}
CRON_SECRET={{ .CRON_SECRET }}
FLUX_COOKIE_KEY={{ .FLUX_COOKIE_KEY }}
JETONS_CLES={{ .JETONS_CLES }}
# Apps ouvertes par l'OIDC du Hub de staging (12/12 : seul le CRM y a son client). Comme en prod : la tuile assure l'espace,
# relié à l'organisation, avant l'entrée OIDC ; sans elle, l'ancien rebond crée un espace que l'OIDC de l'app ne retrouve pas.
{{ with .APPS_OIDC }}APPS_OIDC={{ .Value }}{{ end }}
{{ with nomadVar "nomad/jobs/hub-staging/stack" }}CRM_HUB_API_SECRET={{ .CRM_HUB_API_SECRET }}{{ end }}
# Clé ES256 de la porte MCP (VER-203) et des jetons d'identité OIDC : crm-staging lit sa JWKS pour vérifier le JWT du Hub.
# Au niveau du GROUPE depuis le 12/12 (neuve, kid hub-staging-oidc-2026-12), lue aussi par la tâche hub-staging-oidc : une seule copie.
{{ with nomadVar "nomad/jobs/hub-staging/stack" }}MCP_SIGNING_JWK={{ .MCP_SIGNING_JWK }}{{ end }}
SESSION_HINT_SECRET={{ .SESSION_HINT_SECRET }}
E2E_RATELIMIT_BYPASS_SECRET={{ .E2E_RATELIMIT_BYPASS_SECRET }}
GOOGLE_MAIL_CLIENT_ID={{ .GOOGLE_MAIL_CLIENT_ID }}
GOOGLE_MAIL_CLIENT_SECRET={{ .GOOGLE_MAIL_CLIENT_SECRET }}
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY={{ .STRIPE_PUBLISHABLE_KEY_TEST }}
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY_LIVE={{ .STRIPE_PUBLISHABLE_KEY_TEST }}
STRIPE_SECRET_KEY={{ .STRIPE_SECRET_KEY_TEST }}
STRIPE_SECRET_KEY_LIVE={{ .STRIPE_SECRET_KEY_TEST }}
STRIPE_WEBHOOK_SECRET={{ .STRIPE_WEBHOOK_SECRET_TEST }}
STRIPE_WEBHOOK_SECRET_LIVE={{ .STRIPE_WEBHOOK_SECRET_TEST }}
NOTIFUSE_SECRET_KEY={{ .NOTIFUSE_SECRET_KEY }}
NOTIFUSE_ROOT_EMAIL={{ .NOTIFUSE_ROOT_EMAIL }}
NOTIFUSE_HUB_API_SECRET={{ .NOTIFUSE_HUB_API_SECRET }}
NOTIFUSE_HUB_WEBHOOK_SECRET={{ .NOTIFUSE_HUB_WEBHOOK_SECRET }}
NOTIFUSE_WEBHOOK_TOKEN={{ .NOTIFUSE_WEBHOOK_TOKEN }}
{{ with .PROSPECTION_HUB_API_SECRET }}PROSPECTION_HUB_API_SECRET={{ .Value }}{{ end }}
{{ with .PROSPECTION_TENANT_API_SECRET }}PROSPECTION_TENANT_API_SECRET={{ .Value }}{{ end }}
PROSPECTION_WEBHOOK_TOKEN={{ .PROSPECTION_WEBHOOK_TOKEN }}
ANALYTICS_HUB_API_SECRET={{ .ANALYTICS_HUB_API_SECRET }}
HUB_INVITATION_SECRET_ANALYTICS={{ .HUB_INVITATION_SECRET_ANALYTICS }}
HUB_INVITATION_SECRET_CMS={{ .HUB_INVITATION_SECRET_CMS }}
HUB_INVITATION_SECRET_NOTIFUSE={{ .HUB_INVITATION_SECRET_NOTIFUSE }}
HUB_INVITATION_SECRET_PROSPECTION={{ .HUB_INVITATION_SECRET_PROSPECTION }}
{{ end }}
EOH
      }
      # Moteur des programmes (porte MCP) : adresse relue à chaque programme, un redéploiement ne relance jamais le Hub.
      template {
        destination = "local/programme"
        change_mode = "noop"
        data        = "http://127.0.0.1:3200\n"
      }
      resources {
        # Pic 7 j observé : 201 MiB. La réserve garde 27 % de marge.
        cpu        = 300
        memory     = 256
        memory_max = 1024
      }
    }

    # ---- Mode programme de la porte MCP (docs/CONTRAT-MCP.md) : en prod, un groupe à part sur un autre nœud. Ici dans le
    # groupe : Sablier refuse un job à deux groupes (24/11, hub.staging en 500). Mêmes tâches : moteur sans réseau ni secret.
    # ---- hub-staging-oidc : le fournisseur OpenID Connect du staging (VER-275), émetteur https://hub.staging.veridian.site/oidc ----
    # 12/12 : le staging n'avait aucun OIDC, aucune app ne pouvait s'y éprouver. L'ingress du staging (Sablier, port fixe 19096)
    # n'envoie qu'à Next ; Next relaie `/oidc/*` à cette tâche (next.config.js, rewrites), dans le même groupe. Clé de signature
    # au niveau du groupe (nomad/jobs/hub-staging/stack), lue aussi par la tâche hub-staging : une seule copie.
    task "hub-staging-oidc" {
      driver         = "docker"
      user           = "nextjs"
      shutdown_delay = "5s"
      kill_timeout   = "15s"
      config {
        image           = "ghcr.io/christ-roy/veridian-hub:${var.image_tag}"
        init            = true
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
          "site.veridian.tier"  = "saas-staging"
          "site.veridian.app"   = "hub-oidc"
        }
      }
      template {
        destination = "secrets/oidc.env"
        perms       = "600"
        env         = true
        data        = <<EOH
NODE_ENV=production
OIDC_PORT=3300
OIDC_EMETTEUR=https://hub.staging.veridian.site/oidc
OIDC_HUB_URL=http://127.0.0.1:3000
OIDC_HUB_PUBLIC=https://hub.staging.veridian.site
{{ with nomadVar "nomad/jobs/hub-staging" }}
{{ $dbUser := or .HUB_DATABASE_USER.Value "hub" }}
{{ $dbHost := or .HUB_DATABASE_HOST.Value "127.0.0.1" }}
{{ $dbPort := or .HUB_DATABASE_PORT.Value "5432" }}
{{ $dbName := or .HUB_DATABASE_NAME.Value "hub" }}
{{ $dbSchema := or .HUB_DATABASE_SCHEMA.Value "hub_app" }}
DATABASE_URL=postgresql://{{ $dbUser }}:{{ .HUB_DB_PASSWORD }}@{{ $dbHost }}:{{ $dbPort }}/{{ $dbName }}?schema={{ $dbSchema }}
AUTH_SECRET={{ .AUTH_SECRET }}
{{ end }}
{{ with nomadVar "nomad/jobs/hub-staging/stack" }}MCP_SIGNING_JWK={{ .MCP_SIGNING_JWK }}{{ end }}
{{ with nomadVar "nomad/jobs/hub-staging" }}JETONS_CLES={{ .JETONS_CLES }}{{ end }}
EOH
      }
      resources {
        cpu        = 50
        memory     = 96
        memory_max = 256
      }
    }

    task "hub-staging-programme-moteur" {
      driver = "docker"
      # root dans le conteneur, réduit à quatre capacités : entrer en chroot, changer d'uid, tuer. Sans réseau ni secret.
      user = "root"
      lifecycle {
        hook    = "prestart"
        sidecar = true
      }
      config {
        image           = "ghcr.io/christ-roy/veridian-hub:${var.image_tag}"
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
          "site.veridian.tier"  = "saas-staging"
          "site.veridian.app"   = "hub-programme"
        }
      }
      resources {
        cpu = 200
        # 4 programmes au plus, ~60 Mio chacun à vide, 64 Mo de tas QuickJS et 1 Mo par réponse.
        memory     = 128
        memory_max = 1024
      }
    }

    task "hub-staging-programme-passerelle" {
      driver = "docker"
      user   = "nextjs"
      config {
        image           = "ghcr.io/christ-roy/veridian-hub:${var.image_tag}"
        init            = true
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
          "site.veridian.tier"  = "saas-staging"
          "site.veridian.app"   = "hub-programme"
        }
      }
      env {
        NODE_ENV           = "production"
        PROGRAMME_EMETTEUR = "https://hub.staging.veridian.site"
      }
      template {
        destination = "local/hub-url"
        change_mode = "noop"
        data        = "http://127.0.0.1:3000\n"
      }
      resources {
        cpu    = 50
        memory = 64
      }
    }
  }
}
