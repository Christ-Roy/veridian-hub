/**
 * Sites propres d'une organisation (parente, 30/11, données personnelles) : une liaison Analytics vers CRM ne relaie que les visites des
 * sites qui appartiennent à l'organisation elle-même. Un site géré pour un client n'est JAMAIS relayé vers l'espace de l'organisation qui le
 * gère : ce serait utiliser les données des clients de nos clients pour notre compte (9 visites de morel-volailles et tramtech reçues par
 * l'espace de Veridian dans la nuit du 29 au 30/11, mesurées par le CRM).
 * Fermé par défaut : sans liste, rien ne passe. La liste vit dans `tenants.metadata.sites_propres`, au Hub seul (jamais propagée aux apps),
 * posée par Veridian (`POST /api/admin/tenants/[id]/sites-propres`).
 */
export const DOMAINE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Nom d'hôte normalisé (minuscules, sans point final ni `www.`), ou null s'il n'en est pas un. */
export function hote(brut: unknown): string | null {
  if (typeof brut !== 'string') return null;
  const h = brut.trim().toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
  return DOMAINE.test(h) ? h : null;
}

/** Les domaines propres notés sur le tenant ; tout ce qui n'est pas un domaine est ignoré. */
export function sitesPropres(metadata: unknown): string[] {
  const l = (metadata as { sites_propres?: unknown } | null)?.sites_propres;
  return Array.isArray(l) ? l.map(hote).filter((x): x is string => x !== null) : [];
}

/** Le site appartient-il à l'organisation ? Le domaine lui-même ou l'un de ses sous-domaines ; jamais un domaine qui se termine pareil. */
export function siteDeLOrganisation(site: string, propres: readonly string[]): boolean {
  return propres.some((d) => site === d || site.endsWith(`.${d}`));
}
