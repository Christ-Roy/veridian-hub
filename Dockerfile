# ============================================================================
# STAGE 1: Dependencies
# ============================================================================
FROM node:22-alpine AS deps

# Install dependencies needed for node-gyp
RUN apk add --no-cache libc6-compat

WORKDIR /app

# Copy package files + Prisma schema (needed by postinstall → prisma generate)
COPY package.json pnpm-lock.yaml* pnpm-workspace.yaml ./
COPY prisma ./prisma

# Install pnpm and dependencies
# --ignore-scripts blinde la supply chain : aucun postinstall malveillant
# d'un package npm bumped par Renovate ne s'exécutera ici.
# `prisma generate` est invoqué explicitement après l'install (nécessite
# prisma/schema.prisma déjà copié).
RUN corepack enable && corepack prepare pnpm@10.33.0 --activate
RUN pnpm install --frozen-lockfile --ignore-scripts
RUN pnpm exec prisma generate

# ============================================================================
# STAGE 2: Builder
# ============================================================================
FROM node:22-alpine AS builder

WORKDIR /app

# Copy dependencies from deps stage
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Enable pnpm
RUN corepack enable && corepack prepare pnpm@10.33.0 --activate

# ============================================================================
# BUILD ARGUMENTS - RUNTIME CONFIGURATION
# ============================================================================
# NOUVELLE APPROCHE : Les variables NEXT_PUBLIC_* ne sont PLUS injectées au build-time
# Elles sont maintenant injectées au RUNTIME via docker-compose.
#
# AVANTAGES :
# ✅ Une seule image Docker pour tous les environnements (dev, staging, prod)
# ✅ Pas de rebuild pour changer d'environnement
# ✅ Pas de secrets dans les layers Docker
# ✅ Plus flexible pour les déploiements
#
# COMMENT ÇA MARCHE :
# 1. Le build Next.js se fait SANS variables d'environnement
# 2. Au démarrage du container, les variables sont injectées via ENV
# 3. L'endpoint /api/config expose ces variables au client
# 4. Le EnvProvider charge ces variables au runtime
#
# FALLBACK : Si les variables runtime ne sont pas disponibles, l'app utilise
# les valeurs de build-time (compatibilité avec l'ancien système)
# ============================================================================

# Build the application
# NOTE: No .env files copied - all variables injected at build/runtime via docker-compose
# This makes the image generic and reusable across environments (dev/prod/local)
ENV NEXT_TELEMETRY_DISABLED=1
# Disable SWC lockfile patching to avoid "Cannot read properties of undefined (reading 'os')" error
ENV NEXT_SKIP_NATIVE_POSTINSTALL=1
# Identifiant de déploiement de Next = le commit (VER-270) : pendant un canari, deux versions servent ensemble ; une server action visant l'autre
# version reçoit une erreur de version (rechargement) au lieu de figer la page. Vide hors CI : Next n'en pose pas.
ARG GIT_SHA=
ENV HUB_DEPLOYMENT_ID=$GIT_SHA
RUN pnpm run build
# Migrateur du coffre (VER-284) compilé en .mjs autonome : il tourne dans une allocation du Hub (`nomad alloc exec`), le seul
# endroit qui a à la fois pg-saas, VAULT_ENC_KEY et la clé de signature. Copié avec scripts/ plus bas.
RUN pnpm run build:scripts

# ============================================================================
# STAGE 3: Runner (Production)
# ============================================================================
FROM node:22-alpine AS runner
# Ordre voulu (24/11) : d'abord ce qui ne change pas d'un push à l'autre (paquets, CLI Prisma, atelier, prison), puis le Hub.
# Une couche lourde recopiée à chaque push remplissait le disque du nœud de staging. Dans chaque RUN : le cache npm est retiré
# là où il naît (une couche suivante ne retire rien), et les droits sont posés à la création (un chown ou chmod tardif recopie).
WORKDIR /app

# Set production environment
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# Patch les paquets OS Alpine (openssl/libcrypto3/libssl3, etc.) sans attendre
# que l'image node:22-alpine officielle rebuild. Sans ça, l'image hérite des
# CVE OS publiées entre deux releases Node (ex CVE-2026-45447 openssl HIGH,
# fixée en 3.5.7-r0) → le gate Trivy `CRIT/HIGH bloquant` bloque le deploy prod.
RUN apk upgrade --no-cache

# Create a non-root user
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs && \
    chown nextjs:nodejs /app

# Prisma CLI dans un préfixe ISOLÉ (/opt/prisma-cli), PAS mergé avec le node_modules
# standalone : le CLI prisma 7 embarque @prisma/studio-core qui tire react/react-dom,
# qui entreraient en collision avec le react/react-dom du standalone Next (cp échoue
# sur target existant). L'isolation évite la collision ET garde le standalone intact.
#
# `prisma` (CLI + @prisma/engines, le schema-engine de migration) + `dotenv`
# (importé par prisma.config.ts). Permet `prisma migrate deploy` au boot (cf. CMD).
# Empreinte ~227 Mo. Pinné sur la même version que le devDep du package.json
# (prisma ^7.7.0) — bumper les deux ensemble.
#
# ⚠️ `overrides` : ces `npm install` vivent HORS du lockfile pnpm, donc hors du
# champ `pnpm.overrides` de package.json. Sans le rappel ci-dessous, npm tire
# `deepmerge-ts@7.1.5` via `@prisma/config` — CVE-2026-40345 (HIGH), qui fait
# échouer le gate Trivy image et bloque tout déploiement prod. Le lockfile
# racine, lui, résout bien 8.0.1. Garder les deux bornes alignées.
# Idem pour `effect` (CVE-2026-121707, HIGH, via @prisma/config) depuis le 22/11.
RUN mkdir -p /opt/prisma-cli && \
    echo '{"type":"module","overrides":{"deepmerge-ts":"8.0.1","effect":"3.22.5"}}' > /opt/prisma-cli/package.json && \
    cd /opt/prisma-cli && \
    npm install --omit=dev --no-package-lock \
      prisma@7.7.0 \
      dotenv@17.2.3 && \
    rm -rf /root/.npm

# Atelier « Mon IA » (docs/MON-IA.md) : le binaire officiel Claude Code, par le TypeScript Agent SDK (variante
# musl, compatible Alpine), dans un préfixe ISOLÉ comme le CLI Prisma. Même image que le Hub, autre point
# d'entrée (groupe `atelier` du job Nomad). Le binaire n'est pas modifié (Commercial Terms acceptées par Robert
# le 22/11). Mêmes rappels d'overrides : ces installs vivent hors du lockfile pnpm.
RUN mkdir -p /opt/atelier && \
    echo '{"type":"module","overrides":{"deepmerge-ts":"8.0.1","effect":"3.22.5"}}' > /opt/atelier/package.json && \
    cd /opt/atelier && \
    npm install --omit=dev --no-package-lock \
      @anthropic-ai/claude-agent-sdk@0.3.330 \
      zod@4.6.7 && \
    rm -rf /root/.npm
# Le binaire embarqué par le SDK doit exister et démarrer (23/11 : absent du PATH, la connexion par abonnement
# sortait en ENOENT au premier clic). Image x64 Alpine : variante musl.
RUN /opt/atelier/node_modules/@anthropic-ai/claude-agent-sdk-linux-x64-musl/claude --version
# Mode programme de la porte MCP (programme/, docs/CONTRAT-MCP.md) : la PRISON où tourne le code d'un client. node, ses
# bibliothèques, QuickJS, rien d'autre : ni shell, ni /proc, ni fichier inscriptible. Le superviseur y entre par le chroot
# de coreutils sous un uid réservé (celui de busybox ne change pas d'utilisateur). Versions : celles de package.json.
# pg_dump (client PostgreSQL 17, comme pg-saas) : la preuve du coffre (scripts/preuve-coffre-dump.sh) prend son dump DANS l'allocation.
RUN apk add --no-cache postgresql17-client
RUN apk add --no-cache coreutils && \
    mkdir -p /opt/programme/prison/app && \
    ln -s "$(readlink -f "$(command -v chroot)")" /opt/programme/chroot && \
    /opt/programme/chroot --version | grep -q coreutils && \
    echo '{}' > /opt/programme/prison/app/package.json && cd /opt/programme/prison/app && \
    npm install --omit=dev --no-package-lock --ignore-scripts \
      quickjs-emscripten-core@0.32.0 \
      @jitl/quickjs-wasmfile-release-sync@0.32.0 && \
    cp /usr/local/bin/node /opt/programme/prison/node && \
    for l in $(ldd /usr/local/bin/node | grep -o '/[^ ]*' | sort -u); do mkdir -p "/opt/programme/prison$(dirname "$l")" && cp -L "$l" "/opt/programme/prison$l"; done && \
    rm -rf /root/.npm && chmod -R a+rX,a-w /opt/programme
# Fournisseur OpenID Connect du Hub (oidc/, docs/OIDC-FOURNISSEUR.md) : même image, autre point d'entrée (tâche hub-oidc du
# groupe stack). Dépendances figées par oidc/package-lock.json (npm ci, aucun script d'installation), préfixe isolé comme
# /opt/programme ; ses sources arrivent plus bas, avec le code qui change souvent.
COPY oidc/package.json oidc/package-lock.json /opt/oidc/
RUN cd /opt/oidc && npm ci --omit=dev --ignore-scripts --no-audit --no-fund && rm -rf /root/.npm && \
    node --input-type=module -e "await import('oidc-provider'); await import('pg')"

# Copy built application from builder
COPY --chown=nextjs:nodejs --from=builder /app/public ./public
COPY --chown=nextjs:nodejs --from=builder /app/.next/standalone ./
COPY --chown=nextjs:nodejs --from=builder /app/.next/static ./.next/static
COPY --chown=nextjs:nodejs --from=builder /app/scripts ./scripts

# Prisma schema + migrations + config → nécessaires pour `prisma migrate deploy`
# au boot du container (cf. CMD). Le standalone Next.js ne les embarque pas.
# `prisma.config.ts` (Prisma 7) déclare le schema, le chemin migrations et lit
# DATABASE_URL depuis l'env — chargé nativement par le CLI prisma (loader TS
# bundlé, pas besoin de tsx au runtime).
COPY --chown=nextjs:nodejs --from=builder /app/prisma ./prisma
COPY --chown=nextjs:nodejs --from=builder /app/prisma.config.ts ./prisma.config.ts

# Install runtime dependencies for init-stripe script.
# These are needed because init-stripe.mjs runs before Next.js and isn't in standalone
# Install in /tmp then merge with standalone's node_modules (overwrites are OK - standalone doesn't need these)
# Même remarque que pour /opt/prisma-cli plus bas : install hors lockfile pnpm,
# donc les overrides doivent être rappelés ici.
RUN echo '{"type":"module","overrides":{"deepmerge-ts":"8.0.1","effect":"3.22.5"}}' > /tmp/package.json && \
    cd /tmp && \
    npm install --omit=dev --no-package-lock \
      stripe@14.25.0 \
      @supabase/supabase-js@2.43.4 && \
    chown -R nextjs:nodejs /tmp/node_modules && \
    cp -rp /tmp/node_modules/* /app/node_modules/ && \
    rm -rf /tmp/node_modules /tmp/package.json /root/.npm

# Le code de l'atelier et du mode programme : petit, il change souvent. Tous les modules de l'atelier (30/11 : outils-app.mjs
# oublié dans une liste à la main, les deux ateliers fixes plantaient au démarrage ; garde contrat/atelier-image).
COPY atelier/*.mjs /opt/atelier/

COPY --chmod=0444 programme/executeur.mjs /opt/programme/prison/app/executeur.mjs
COPY --chmod=0444 programme/superviseur.mjs programme/passerelle.mjs /opt/programme/
# La prison démarre pour de vrai, sous un uid réservé, environnement vide.
RUN printf '%s\n' '{"t":"programme","code":"return 6*7","reprise":null}' | (cat; sleep 5) | \
      env -i /opt/programme/chroot --userspec=20001:20001 --groups= /opt/programme/prison /node /app/executeur.mjs | grep -q '"valeur":42'
# hub-oidc : les sources seules (pas les tests), puis chargement réel de tous ses modules (oidc-provider compris).
COPY oidc/*.mjs /opt/oidc/
RUN chmod -R a+rX,a-w /opt/oidc && node --input-type=module -e "await import('/opt/oidc/serveur.mjs')"

# npm et corepack ne servent qu'à fabriquer les deux ensembles de dépendances
# ci-dessus. Le runtime lance directement node et le CLI Prisma. Les retirer de
# l'image finale réduit la surface d'attaque et supprime leurs dépendances
# bundlées vulnérables sans altérer l'application.
RUN rm -rf \
      /usr/local/lib/node_modules/npm \
      /usr/local/lib/node_modules/corepack && \
    rm -f \
      /usr/local/bin/npm \
      /usr/local/bin/npx \
      /usr/local/bin/corepack \
      /usr/local/bin/pnpm \
      /usr/local/bin/pnpx && \
    test ! -e /usr/local/lib/node_modules/npm && \
    test ! -e /usr/local/lib/node_modules/corepack

# SHA du commit, lu par /api/health (la CI passe --build-arg GIT_SHA=${{ github.sha }}).
ARG GIT_SHA=
ENV HUB_GIT_SHA=$GIT_SHA

# Switch to non-root user
USER nextjs

# Expose port 3000
EXPOSE 3000

# Set hostname to listen on all interfaces (required for Docker)
ENV HOSTNAME="0.0.0.0"
ENV PORT=3000

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
  CMD node -e "require('http').get('http://localhost:3000/api/health', (r) => {process.exit(r.statusCode === 200 ? 0 : 1)})"

# Start the application : migrations Prisma au boot → init Stripe → serveur Next.
#
# `prisma migrate deploy` :
#   - IDEMPOTENT : n'applique que les migrations manquantes (compare au
#     _prisma_migrations de la DB), exit 0 si tout est déjà appliqué.
#   - FAIL FAST : si une migration échoue (ou DB injoignable), exit non-zero →
#     le `&&` court-circuite, server.js NE démarre PAS. Mieux qu'un 500
#     silencieux sur table inexistante (cf. incident réconciliateur 2026-06-15,
#     todo/done/2026-06-15-staging-migrations-prisma-non-appliquees.md).
#   - CONCURRENCE : Prisma pose un advisory lock Postgres (pg_advisory_lock)
#     avant d'appliquer → si plusieurs replicas démarrent en parallèle, un seul
#     applique, les autres attendent puis voient "no pending". Safe au scale.
#   - Lit DATABASE_URL via prisma.config.ts (Prisma 7) — même URL que le runtime.
#   - CLI dans le préfixe isolé /opt/prisma-cli ; NODE_PATH résout `dotenv`
#     importé par prisma.config.ts. CWD=/app pour trouver prisma/ + prisma.config.ts.
CMD ["sh", "-c", "NODE_PATH=/opt/prisma-cli/node_modules node /opt/prisma-cli/node_modules/prisma/build/index.js migrate deploy && node scripts/init-stripe.mjs && node server.js"]

# ============================================================================
# STAGE 4: Development (with hot reload)
# ============================================================================
FROM node:22-alpine AS dev

WORKDIR /app

# Install dependencies for node-gyp and wget for healthcheck
RUN apk add --no-cache libc6-compat wget

# Enable pnpm
RUN corepack enable && corepack prepare pnpm@10.33.0 --activate

# Copy package files and install dependencies in the image
# This avoids reinstalling everything on every container start
COPY package.json pnpm-lock.yaml* pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

# Set development environment
ENV NODE_ENV=development
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME="0.0.0.0"
ENV PORT=3000

# Expose port 3000
EXPOSE 3000

# Health check adapted for dev (more permissive)
# - start-period: 2 minutes to allow for initial setup
# - retries: 5 to be more tolerant during dev restarts
HEALTHCHECK --interval=30s --timeout=10s --start-period=2m --retries=5 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:3000/api/health || exit 1

# Start in dev mode with hot reload + Stripe init + Dev user seed
# The source code will be mounted as a volume
# Only install new dependencies if package.json changed (--prefer-offline is fast)
#
# Workflow:
# 1. Install dependencies (if package.json changed)
# 2. Initialize Stripe products (sync to Supabase)
# 3. Start Next.js dev server in background
# 4. Seed dev user + provision tenants (waits for server to be ready)
# 5. Bring server to foreground (keeps container alive)
CMD ["sh", "-c", "\
  pnpm install --prefer-offline && \
  node scripts/init-stripe.mjs && \
  echo '🚀 Starting Next.js dev server...' && \
  pnpm dev & \
  SERVER_PID=$! && \
  echo '⏳ Waiting 5s for server to initialize...' && \
  sleep 5 && \
  echo '🌱 Seeding dev user...' && \
  node scripts/dev/seed-dev-user.mjs && \
  echo '✅ Dev environment ready!' && \
  wait $SERVER_PID \
"]
