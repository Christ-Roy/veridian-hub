/**
 * Fournisseurs de données qu'un espace client (tenant) relie à Veridian : Microsoft 365 pour le mail (Graph). Chacun est un client OAuth classique,
 * créé à la main chez le fournisseur (geste de Robert) : son identifiant et son secret sont lus dans l'environnement, jamais en base, jamais affichés.
 * Ajouter un fournisseur = une entrée ici + ses deux variables au job (`deploy/hub.nomad.hcl`). Aucune logique propre à un fournisseur ailleurs.
 */

export type Fournisseur = {
  cle: string;
  nom: string;
  autorisation: string;
  jeton: string;
  /** Hôtes où l'on s'autorise (sortie gardée). Une adresse ailleurs : refus, jamais suivi. */
  hotes: readonly string[];
  /** Portées de base, toujours demandées (identité, refresh token). `offline_access` : sans lui rien ne dure. */
  base: readonly string[];
  /** Usages demandables, chacun avec ses portées. Une app ne demande que les usages qui lui sont permis (APPS_FOURNISSEURS). */
  usages: Readonly<Record<string, readonly string[]>>;
  /** Noms des variables d'environnement qui portent l'identifiant et le secret du client. */
  client: { id: string; secret: string };
  /** Paramètres de départ propres au fournisseur. */
  depart?: Readonly<Record<string, string>>;
};

export const FOURNISSEURS: Readonly<Record<string, Fournisseur>> = {
  microsoft: {
    cle: 'microsoft',
    nom: 'Microsoft 365',
    autorisation: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    jeton: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    hotes: ['login.microsoftonline.com'],
    base: ['openid', 'email', 'offline_access', 'User.Read'],
    usages: {
      mail: ['Mail.Read', 'Mail.ReadWrite', 'Mail.Send'],
      agenda: ['Calendars.ReadWrite'],
      contacts: ['Contacts.Read'],
    },
    client: { id: 'INTEG_MICROSOFT_CLIENT_ID', secret: 'INTEG_MICROSOFT_CLIENT_SECRET' },
    depart: { prompt: 'select_account' },
  },
};

export const fournisseur = (cle: unknown): Fournisseur | null => (typeof cle === 'string' && Object.hasOwn(FOURNISSEURS, cle) ? FOURNISSEURS[cle] : null);

/** Les portées à demander pour un ensemble d'usages : la base, puis les portées de chaque usage. Un usage inconnu : null (refus). */
export function porteesDe(f: Fournisseur, usages: readonly string[]): string[] | null {
  if (usages.length === 0 || usages.some((u) => !Object.hasOwn(f.usages, u))) return null;
  return Array.from(new Set([...f.base, ...usages.flatMap((u) => f.usages[u])]));
}

/**
 * Applications qui peuvent demander un consentement ou un jeton. Clé = valeur de l'en-tête `x-veridian-app` (signée), secret = `HUB_API_SECRET`
 * de l'app, `appKey` = son interrupteur dans `tenant_apps` : un espace ne sert un jeton qu'à une app qu'il a activée.
 */
export const APPS_FOURNISSEURS: Readonly<Record<string, { secret: string; appKey: string; usages: readonly string[] }>> = {
  twenty: { secret: 'CRM_HUB_API_SECRET', appKey: 'twenty', usages: ['mail', 'agenda', 'contacts'] },
  notifuse: { secret: 'NOTIFUSE_HUB_API_SECRET', appKey: 'notifuse', usages: ['mail'] },
  prospection: { secret: 'PROSPECTION_HUB_API_SECRET', appKey: 'prospection', usages: [] },
  analytics: { secret: 'ANALYTICS_HUB_API_SECRET', appKey: 'analytics', usages: [] },
  cms: { secret: 'CMS_HUB_API_SECRET', appKey: 'cms', usages: [] },
};

/** L'app a-t-elle le droit de demander ces usages sur ce fournisseur ? */
export const usagesPermis = (app: string, usages: readonly string[]): boolean => {
  const cfg = Object.hasOwn(APPS_FOURNISSEURS, app) ? APPS_FOURNISSEURS[app] : null;
  return cfg !== null && usages.length > 0 && usages.every((u) => cfg.usages.includes(u));
};

/** Où l'on revient après le consentement : hôtes des apps, prod et staging. Un autre hôte : refus. */
export const RETOURS_AUTORISES: readonly string[] = [
  'crm.app.veridian.site',
  'notifuse.app.veridian.site',
  'prospection.app.veridian.site',
  'analytics.app.veridian.site',
  'cms.veridian.site',
  'notifuse.staging.veridian.site',
  'prospection.staging.veridian.site',
  'analytics.staging.veridian.site',
  'cms.staging.veridian.site',
];

/** Une adresse de retour HTTPS, d'un hôte d'app autorisé, sans identifiant. Renvoie l'adresse normalisée, ou null. */
export function retourAutorise(brut: unknown): string | null {
  if (typeof brut !== 'string' || brut.length > 500) return null;
  try {
    const u = new URL(brut);
    if (u.protocol !== 'https:' || u.username || u.password || !RETOURS_AUTORISES.includes(u.host)) return null;
    return u.toString();
  } catch {
    return null;
  }
}
