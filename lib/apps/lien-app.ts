/**
 * Lien d'ouverture d'une app depuis le Hub.
 * - Rebond signé (VER-106) : `/login?next=<app>`, jamais un jeton gardé.
 * - OIDC (VER-275) : une app listée dans `APPS_OIDC` (variable `nomad/jobs/hub`, comme `HMAC_V2_APPS`) s'ouvre DIRECTEMENT à son
 *   entrée OIDC ; elle lance elle-même `/oidc/auth` en `prompt=none`, le Hub ne fabrique plus de lien signé. On n'y ajoute une app
 *   qu'après sa bascule prouvée par la batterie (cas 61 et 62) ; la retirer de la liste rétablit le rebond, sans déploiement de code.
 * `null` : l'app n'est pas branchée ici.
 */
const ADRESSES: Record<string, (e: NodeJS.ProcessEnv) => string | undefined> = {
  crm: (e) => e.CRM_API_URL,
  notifuse: (e) => (e.NOTIFUSE_API_URL ? `${e.NOTIFUSE_API_URL.replace(/\/+$/, '')}/console` : undefined),
  prospection: (e) => e.NEXT_PUBLIC_PROSPECTION_URL,
  academy: (e) => e.ACADEMY_API_URL,
  builder: (e) => (e.BUILDER_API_URL && e.BUILDER_HUB_API_SECRET ? e.BUILDER_API_URL : undefined),
};

/** Entrée OIDC de chaque app qui en a une (adresse donnée par l'app, figée ici). */
const ENTREES_OIDC: Record<string, (e: NodeJS.ProcessEnv) => string | undefined> = {
  notifuse: (e) => (e.NOTIFUSE_API_URL ? `${e.NOTIFUSE_API_URL.replace(/\/+$/, '')}/veridian/oidc/start?prompt=none` : undefined),
  prospection: (e) => (e.NEXT_PUBLIC_PROSPECTION_URL ? `${e.NEXT_PUBLIC_PROSPECTION_URL.replace(/\/+$/, '')}/` : undefined),
  builder: (e) => (e.BUILDER_API_URL ? `${e.BUILDER_API_URL.replace(/\/+$/, '')}/` : undefined),
  // Academy (6a86050) : sa racine relance prompt=none.
  academy: (e) => (e.ACADEMY_API_URL ? `${e.ACADEMY_API_URL.replace(/\/+$/, '')}/` : undefined),
};

export function appsOidc(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.APPS_OIDC ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

export function lienApp(cle: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (appsOidc(env).includes(cle)) {
    const entree = ENTREES_OIDC[cle]?.(env);
    if (entree) return entree;
  }
  return lienRebond(cle, env);
}

/**
 * Le chemin du rebond signé (`/login?next=<app>`), même pour une app passée en OIDC : c'est la seule porte d'un emprunt après la
 * coupure (CONTRAT-HUB §6bis.8.3). Toujours un chemin du Hub, jamais une adresse absolue (12/12 : l'entrée OIDC d'Academy et de
 * Prospection, collée derrière le Hub, donnait app.veridian.site/https:/…).
 */
export function lienRebond(cle: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const base = ADRESSES[cle]?.(env);
  return base ? `/login?next=${encodeURIComponent(`${base.replace(/\/+$/, '')}/`)}` : null;
}
