const path = require('path');

// Ateliers UI (`app/dev/**`) : les fichiers `page.dev.tsx` / `layout.dev.tsx`
// ne sont reconnus comme routes que hors production. En build prod, ces
// extensions ne sont PAS déclarées → la route n'existe pas dans le bundle.
// Second verrou (runtime) dans `lib/dev/harness-guard.ts`.
const isProdBuild = process.env.NODE_ENV === 'production';
const pageExtensions = isProdBuild
  ? ['tsx', 'ts', 'jsx', 'js']
  : ['dev.tsx', 'dev.ts', 'tsx', 'ts', 'jsx', 'js'];

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Enable standalone output for Docker
  output: 'standalone',

  // Le commit construit (Dockerfile, ARG GIT_SHA) : deux versions servies pendant un canari se reconnaissent (VER-270, piège mesuré chez Academy).
  deploymentId: process.env.HUB_DEPLOYMENT_ID || undefined,

  pageExtensions,

  // Image optimization — WHITELIST STRICTE pour bloquer SSRF (CVE-2024-34351)
  // et abuse de bande passante via /_next/image?url=<anything>.
  //
  // Avant 2026-05-20 : `hostname: '**'` = catastrophe sécu (wildcard total).
  // Maintenant : on whitelist UNIQUEMENT les hostnames vraiment utilisés.
  // Si on ajoute un nouveau provider d'avatars (ex. Microsoft Graph), il
  // faudra l'ajouter explicitement ici. Le `<Image>` avec un hostname non-
  // whitelisté retourne 400.
  images: {
    remotePatterns: [
      // Avatars Google OAuth (User.image après login Google)
      { protocol: 'https', hostname: 'lh3.googleusercontent.com' },
      // Avatars Microsoft Graph (futur — pas utilisé actuellement mais
      // l'OAuth Microsoft retourne potentiellement une URL ici)
      { protocol: 'https', hostname: 'graph.microsoft.com' },
      // Assets internes Veridian (CDN futur, logos, etc.)
      { protocol: 'https', hostname: 'cdn.veridian.site' },
      { protocol: 'https', hostname: 'assets.internal.veridian.site' },
    ],
    // Sert les images Next-optimisées avec Content-Disposition: attachment
    // → empêche le rendu inline de fichiers non-image qui auraient passé
    // les filtres (défense en profondeur).
    contentDispositionType: 'attachment',
    // CSP minimaliste pour les images servies par /_next/image : interdit
    // toute action active (script, frame). Cf. doc Next.js sur image security.
    contentSecurityPolicy: "default-src 'none'; script-src 'none'; sandbox;",
  },

  // Allow cross-origin requests in dev mode (behind Traefik reverse proxy)
  // `100.108.136.89` = IP Tailscale du bastion : le dev server des ateliers UI
  // s'y bind (jamais sur 0.0.0.0, rien ne sort sur l'IP publique Contabo).
  allowedDevOrigins: [
    'https://dev.veridian.site',
    '100.108.136.89',
    'contabo-bastion',
  ],

  // Fournisseur OIDC (hub-oidc, VER-275) : en prod, Traefik envoie `/oidc/*` à la tâche hub-oidc avant Next (routeur
  // huboidc, priorité 100), cette règle n'y sert jamais. Le staging, routé par l'ingress vers Next seul (Sablier, port fixe),
  // atteint par elle la tâche hub-oidc du même groupe (12/12 : le staging n'avait aucun OIDC). `/oidc/` avec la barre :
  // `/oidc-interne/…` (appels du Hub, réseau du groupe) ne sort jamais.
  async rewrites() {
    return { beforeFiles: [{ source: '/oidc/:chemin*', destination: 'http://127.0.0.1:3300/oidc/:chemin*' }] };
  },

  // Aucun site tiers ne peut afficher le Hub dans une iframe : la connexion et le rebond y ouvriraient une
  // session à l'insu de l'utilisateur.
  async headers() {
    return [
      {
        // CASA (ASVS V14.4, VER-292) : le Hub n'utilise ni caméra, ni micro, ni géolocalisation, ni USB ; une page
        // encadrée ou injectée ne peut pas les demander en son nom. Garde : __tests__/config/next-config-permissions-policy.test.ts.
        source: '/:path*',
        headers: [
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), usb=()' },
        ],
      },
      {
        // Tout sauf la fenêtre de l'assistant.
        source: '/((?!ia/chat).*)',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'self'" },
        ],
      },
      {
        // L'Assistant Veridian (docs/MON-IA.md) s'affiche dans les apps, et seulement elles : les sites
        // clients (<nom>.veridian.site) ne sont pas des apps et ne peuvent pas l'encadrer (une page
        // hostile ferait cliquer « Autoriser » à l'insu de l'utilisateur). Plus les espaces du CRM
        // (*.crm.app.veridian.site) : il a son chat natif depuis le 23/11.
        source: '/ia/chat',
        headers: [
          { key: 'Content-Security-Policy', value: "frame-ancestors 'self' https://*.app.veridian.site" },
        ],
      },
    ];
  },

  // Routes auth dépréciées — anciennement des pages stub `redirect('/login')`.
  // Supprimées au profit de redirects 308 gérés par Next (pas de bundle React
  // pour 4 lignes de redirect). /login reste l'entrée canonique d'auth.
  async redirects() {
    return [
      { source: '/signin', destination: '/login', permanent: true },
      { source: '/signin1', destination: '/login', permanent: true },
      // /docs (anciennement page vitrine du Hub, indexée) → site vitrine.
      // 301 pour transférer le jus SEO vers veridian.site. Le Hub n'héberge
      // plus de doc publique.
      { source: '/docs', destination: 'https://veridian.site', permanent: true },
      { source: '/docs/:path*', destination: 'https://veridian.site', permanent: true },
    ];
  },

  // Skip type checking and linting during build for faster builds
  // Type checking should be done in CI/CD
  typescript: {
    ignoreBuildErrors: false, // Keep type checking enabled for safety
  },
  eslint: {
    ignoreDuringBuilds: true, // Skip ESLint during builds
  },

  // Webpack config
  webpack: (config, { dev, isServer }) => {
    // Alias @veridian/shared → ./shared/shared/index.ts (Git submodule veridian-infra).
    // Le tsconfig paths ne suffit pas car le bundling Next se fait via webpack
    // qui doit savoir résoudre l'alias en runtime (pas juste typecheck).
    config.resolve.alias = {
      ...(config.resolve.alias || {}),
      '@veridian/shared': path.resolve(__dirname, 'shared/shared/index.ts'),
    };

    // Remove console.* calls in production
    if (!dev && !isServer) {
      config.optimization = {
        ...config.optimization,
        minimize: true,
        minimizer: config.optimization.minimizer.map((plugin) => {
          if (plugin.constructor.name === 'TerserPlugin') {
            return new plugin.constructor({
              ...plugin.options,
              terserOptions: {
                ...plugin.options.terserOptions,
                compress: {
                  ...plugin.options.terserOptions?.compress,
                  drop_console: true, // Remove all console.* in production
                },
              },
            });
          }
          return plugin;
        }),
      };
    }
    return config;
  },
};

module.exports = nextConfig;
