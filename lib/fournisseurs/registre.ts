import { ALLOWED_RETURN_HOSTS } from '@/lib/mail/oauth-cookies';

/**
 * Fournisseurs de données qu'un espace client (tenant) relie à Veridian : Microsoft 365, Google Workspace, Infomaniak. Chacun est un client OAuth classique,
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
  /** Émetteurs acceptés dans l'id_token : exacts, ou préfixes s'ils finissent par « / » (Microsoft : un émetteur par annuaire). */
  emetteurs: readonly string[];
  /** Point userinfo : l'identité y est relue quand le point de jeton ne rend pas d'id_token. */
  userinfo?: string;
  /**
   * Vrai : les portées accordées sont celles que rend le point de jeton (`scope`), pas celles demandées. Google laisse la personne décocher une
   * portée (consentement granulaire) : on ne garde que ce qu'elle a vraiment accordé.
   */
  scopesRendus?: boolean;
  /** Vrai : le renouvellement part sans `scope` (Google et Infomaniak ne réduisent pas un jeton : le paramètre peut faire échouer). */
  renouvelerSansScope?: boolean;
  /** Usages que le fournisseur n'ouvre pas encore à notre client (affichés « en attente », jamais demandés). */
  enAttente?: readonly string[];
};

export const FOURNISSEURS: Readonly<Record<string, Fournisseur>> = {
  microsoft: {
    cle: 'microsoft',
    nom: 'Microsoft 365',
    autorisation: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    jeton: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    hotes: ['login.microsoftonline.com'],
    base: ['openid', 'profile', 'email', 'offline_access', 'User.Read'],
    usages: {
      mail: ['Mail.Read', 'Mail.ReadWrite', 'Mail.Send'],
      agenda: ['Calendars.ReadWrite'],
      contacts: ['Contacts.Read'],
      fichiers: ['Files.Read'],
    },
    client: { id: 'INTEG_MICROSOFT_CLIENT_ID', secret: 'INTEG_MICROSOFT_CLIENT_SECRET' },
    depart: { prompt: 'select_account' },
    emetteurs: ['https://login.microsoftonline.com/'],
  },
  // 08/12 : client créé dans la console Google (INTEG_GOOGLE_*, partagé avec les connecteurs). Gmail lu ou envoyé = portée restreinte : sans
  // vérification Google, seuls les comptes de test (ou ceux de l'organisation si l'audience est interne) consentent.
  google: {
    cle: 'google',
    nom: 'Google Workspace',
    autorisation: 'https://accounts.google.com/o/oauth2/v2/auth',
    jeton: 'https://oauth2.googleapis.com/token',
    hotes: ['accounts.google.com'],
    base: ['openid', 'email', 'profile'],
    usages: {
      mail: ['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.send'],
      agenda: ['https://www.googleapis.com/auth/calendar.events.readonly'],
      contacts: ['https://www.googleapis.com/auth/contacts.readonly'],
      // 19/12 (VER-289, dossier de vérification Google) : Drive (portée RESTREINTE) et Search Console retirés, ils ne servaient qu'au banc de
      // l'admin. Chaque portée de ce client est justifiée devant Google : n'en ajouter qu'avec son usage réel (__tests__/contrat/portees-google).
    },
    client: { id: 'INTEG_GOOGLE_CLIENT_ID', secret: 'INTEG_GOOGLE_CLIENT_SECRET' },
    // offline + consent : Google ne rend un refresh token qu'à ces deux conditions. include_granted_scopes : le consentement s'ajoute.
    depart: { access_type: 'offline', prompt: 'consent select_account', include_granted_scopes: 'true' },
    emetteurs: ['https://accounts.google.com', 'accounts.google.com'],
    scopesRendus: true,
    renouvelerSansScope: true,
  },
  // 08/12 : client « Veridian Hub » (id 14886). Infomaniak n'ouvre que l'identité : mail, agenda, contacts et kDrive attendent leur réponse
  // (ticket INK-MAS-41199-166). Pas d'offline_access chez eux : le refresh token vient avec le code, s'il vient.
  infomaniak: {
    cle: 'infomaniak',
    nom: 'Infomaniak',
    autorisation: 'https://login.infomaniak.com/authorize',
    jeton: 'https://login.infomaniak.com/token',
    hotes: ['login.infomaniak.com'],
    base: ['openid', 'profile', 'email'],
    usages: { profil: ['phone'] },
    client: { id: 'INTEG_INFOMANIAK_CLIENT_ID', secret: 'INTEG_INFOMANIAK_CLIENT_SECRET' },
    emetteurs: ['https://login.infomaniak.com'],
    userinfo: 'https://login.infomaniak.com/oauth2/userinfo',
    enAttente: ['mail', 'agenda', 'contacts', 'fichiers'],
    renouvelerSansScope: true,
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

/**
 * La page d'administration « Intégrations » du Hub (provisoire, 08/12) : elle consent pour un espace sans passer par une app. Son état est scellé par
 * le Hub derrière une session d'administrateur ; jamais une valeur que porte un appel signé (`x-veridian-app` ne la connaît pas).
 */
export const APP_ADMIN = 'hub-admin';

/** Où l'on revient après le consentement : les hôtes d'apps déjà autorisés pour le rebond (source unique, lib/mail/oauth-cookies), plus le CRM. */
export const RETOURS_AUTORISES: readonly string[] = [...ALLOWED_RETURN_HOSTS, 'crm.app.veridian.site', 'crm.staging.veridian.site'];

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
